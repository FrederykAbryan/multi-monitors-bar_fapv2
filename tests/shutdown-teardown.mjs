// Issue #70: on logout GNOME Shell disposes Main.panel's boxes and our own
// panel boxes, then spins a nested main loop in its 'shutdown' handler. Any
// refresh or geometry-sync timeout still pending fires there and touches
// disposed actors, which can abort the shell. Teardown must cancel them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

let nextId = 100;
const pending = new Map();
const removed = [];
const context = vm.createContext({
    GLib: {
        PRIORITY_DEFAULT: 0,
        SOURCE_REMOVE: false,
        timeout_add(_prio, _delay, cb) { const id = nextId++; pending.set(id, cb); return id; },
        source_remove(id) { removed.push(id); pending.delete(id); },
    },
    GObject: { signal_lookup: () => false },
    St: { Icon: class {} },
    Main: {},
});

// Pull methods out of a class body by indentation ('        ' in mmpanel.js,
// '\t' in mmlayout.js) and evaluate them as an object literal.
function methods(file, className, names, indent) {
    const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    const body = source.slice(source.indexOf('class ' + className));
    return vm.runInContext('({' + names.map(name => {
        const start = body.indexOf('\n' + indent + name + '(');
        assert.ok(start >= 0, `${className}.${name}`);
        const end = body.indexOf('\n' + indent + '}', start + 1) + indent.length + 2;
        return body.slice(start, end);
    }).join(',') + '})', context);
}
function fire(id) {
    const cb = pending.get(id);
    pending.delete(id);
    return cb?.();
}

// --- mmpanel.js: Main.panel boxes destroyed during shell teardown ----------
{
    class Box {
        handlers = [];
        connectObject(...args) {
            args.pop();
            for (let i = 0; i < args.length; i += 2)
                this.handlers.push([args[i], args[i + 1]]);
        }
        disconnectObject() {}
        get_children() { return []; }
        emit(signal) { this.handlers.filter(([s]) => s === signal).forEach(([, cb]) => cb()); }
    }
    const leftBox = new Box(), centerBox = new Box(), rightBox = new Box();
    context.Main.panel = { _leftBox: leftBox, _centerBox: centerBox, _rightBox: rightBox };

    const panel = methods('mmpanel.js', 'MultiMonitorsPanel', [
        '_connectPrimaryPanelBoxWatchers', '_stopPanelRefreshes',
        '_schedulePanelRefresh', '_updatePanel',
    ], '        ');
    let rebuilds = 0;
    Object.assign(panel, {
        _settings: {}, _primaryPanelBoxes: [], _panelRefreshTimeouts: [],
        _initialCheckTimeouts: [],
        _cloneAllMainPanelIndicators() { rebuilds++; },
        _ensureQuickSettingsRightmost() {},
        _hideIndicators() {},
    });
    panel._connectPrimaryPanelBoxWatchers();

    // Normal operation: a refresh is scheduled and runs.
    panel._schedulePanelRefresh([50]);
    fire(panel._panelRefreshTimeouts[0]);
    assert.equal(rebuilds, 1, 'refresh rebuilds mirrors while the shell is alive');

    // Teardown: refreshes and initial checks are pending when the boxes die.
    panel._schedulePanelRefresh([50, 250, 1000]);
    const refreshIds = [...panel._panelRefreshTimeouts];
    const initialId = context.GLib.timeout_add(0, 1000, () => panel._updatePanel());
    panel._initialCheckTimeouts.push(initialId);
    removed.length = 0;

    leftBox.emit('destroy');
    assert.deepEqual(removed.sort(), [...refreshIds, initialId].sort(),
        'destroying a Main.panel box cancels every pending refresh and initial check');
    assert.equal(panel._panelRefreshTimeouts.length, 0);
    assert.equal(panel._initialCheckTimeouts.length, 0);

    const before = pending.size;
    panel._schedulePanelRefresh([50, 250, 1000]); // child-removed during teardown
    assert.equal(pending.size, before, 'no refresh is scheduled after teardown starts');

    panel._updatePanel(); // a source that already fired in the nested loop
    assert.equal(rebuilds, 1, 'no rebuild from disposed Main.panel boxes');
    console.log('Panel refresh teardown checks passed');
}

// --- mmpanel.js: the MessageTray dies first -----------------------------------
{
    const trayHandlers = [];
    context.Main.messageTray = {
        connectObject(signal, cb) { trayHandlers.push([signal, cb]); },
    };
    context.Main.extensionManager = { connect: () => 1 };
    const panel = methods('mmpanel.js', 'MultiMonitorsPanel', [
        '_startExtensionWatcher', '_stopPanelRefreshes', '_schedulePanelRefresh',
    ], '        ');
    Object.assign(panel, {
        _settings: {}, _panelRefreshTimeouts: [],
        _onExtensionStateChanged() {},
        _connectPrimaryPanelBoxWatchers() {},
        _updatePanel() { assert.fail('no refresh after the tray is gone'); },
    });
    panel._startExtensionWatcher();
    panel._schedulePanelRefresh([50, 250]);
    const ids = [...panel._panelRefreshTimeouts, ...panel._initialCheckTimeouts];
    removed.length = 0;

    trayHandlers.filter(([s]) => s === 'destroy').forEach(([, cb]) => cb());
    assert.deepEqual(removed.sort(), ids.sort(),
        'destroying the MessageTray cancels refreshes and initial checks');
    ids.forEach(fire); // anything already queued must not rebuild either
    delete context.Main.messageTray;
    console.log('MessageTray teardown checks passed');
}

// --- mmlayout.js: our own panel boxes disposed from C -----------------------
{
    const layout = methods('mmlayout.js', 'MultiMonitorsLayoutManager', [
        '_scheduleGeometrySync', '_panelBoxesTornDown', '_syncPanelsToCurrentMonitors',
    ], '\t');
    const box = methods('mmlayout.js', 'MultiMonitorsPanelBox', ['updatePanel'], '\t');
    let touched = 0, relayouts = 0;
    Object.assign(box, {
        disposed: false,
        _syncFullscreenVisibility() { touched++; },
        _getStablePanelHeight: () => 30,
        _applyMonitorGeometry() {},
    });
    context.Main.layoutManager = {
        primaryIndex: 0,
        monitors: [{ index: 0 }, { index: 1, x: 0, y: 0, width: 10, height: 10 }],
    };
    context.Main.mmPanel = [{ queue_relayout() { relayouts++; } }];
    context.getMMPanelArray = () => context.Main.mmPanel;
    Object.assign(layout, { mmPanelBox: [box], _geometrySyncTimeoutIds: [] });

    layout._scheduleGeometrySync();
    assert.equal(touched, 1, 'sync applies geometry while the box is alive');
    assert.equal(layout._geometrySyncTimeoutIds.length, 6);
    const syncIds = [...layout._geometrySyncTimeoutIds];

    box.disposed = true; // stage teardown disposes the box from C
    removed.length = 0;
    fire(syncIds[0]);
    assert.equal(touched, 1, 'no geometry write to a disposed panel box');
    assert.equal(relayouts, 1, 'no relayout of panels inside a disposed box');
    assert.deepEqual(removed.sort(), syncIds.sort(),
        'first sync after teardown cancels the remaining ones');
    assert.equal(layout._geometrySyncTimeoutIds.length, 0);

    const before = pending.size;
    layout._scheduleGeometrySync(); // workareas-changed during teardown
    assert.equal(pending.size, before, 'no geometry sync is scheduled after teardown');
    assert.equal(touched, 1);

    box.updatePanel({ index: 1, x: 0, y: 0, width: 10, height: 10 });
    assert.equal(touched, 1, 'updatePanel is a no-op on a disposed box');
    console.log('Geometry sync teardown checks passed');
}
