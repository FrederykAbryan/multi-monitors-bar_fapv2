// The overview dash may be destroyed before DashMonitorIsolation: Dash to Dock
// destroys its DockDash when it is disabled first (the screen shield disables
// every extension) or rebuilds its docks. destroy() must then not touch the
// disposed dash: its _queueRedisplay() throws "Invalid work id" and aborted
// the extension's disable() half-way.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

class Signals {
    handlers = new Map();
    nextId = 1;
    connect(name, callback) {
        const id = this.nextId++;
        this.handlers.set(id, {name, callback});
        return id;
    }
    disconnect(id) {
        assert.ok(this.handlers.delete(id), `disconnect of unknown handler ${id}`);
    }
    connectObject(...args) {
        const owner = args.pop();
        for (let i = 0; i < args.length; i += 2)
            (owner.owned ??= []).push([this, this.connect(args[i], args[i + 1])]);
    }
    disconnectObject(owner) {
        owner.owned = (owner.owned ?? []).filter(([object, id]) => {
            if (object !== this)
                return true;
            // GJS's signal tracker already dropped a destroyed emitter's handlers.
            if (!this.destroyed)
                this.disconnect(id);
            return false;
        });
    }
    emit(name, ...args) {
        for (const {name: n, callback} of [...this.handlers.values()])
            if (n === name) callback(this, ...args);
    }
}

// An actor that, like a disposed GObject, must not be used after destroy().
// Clutter emits 'destroy' while the actor is still alive, then disposes it.
function actor(props = {}) {
    const target = Object.assign(new Signals(), props);
    const proxy = new Proxy(target, {
        get(t, prop) {
            assert.ok(!t.destroyed || prop === 'destroyed',
                `access to disposed actor: ${String(prop)}`);
            return t[prop];
        },
        set(t, prop, value) {
            assert.ok(!t.destroyed, `write to disposed actor: ${String(prop)}`);
            t[prop] = value;
            return true;
        },
    });
    target.destroy = () => {
        target.emit('destroy');
        target.handlers.clear();
        target.destroyed = true;
    };
    return {proxy, target};
}

class Sources {
    pending = new Map();
    nextId = 1;
    add(callback) {
        const id = this.nextId++;
        this.pending.set(id, callback);
        return id;
    }
    remove(id) {
        assert.ok(this.pending.delete(id), `removal of unknown source ${id}`);
    }
}

const timeouts = new Sources();
const laters = new Sources();
const display = new Signals();
const workspaceManager = new Signals();
const layoutManager = new Signals();
layoutManager.primaryIndex = 0;
const context = vm.createContext({
    GLib: {
        PRIORITY_DEFAULT: 0,
        SOURCE_REMOVE: false,
        USEC_PER_SEC: 1000000,
        get_monotonic_time: () => 0,
        timeout_add: (_priority, _ms, callback) => timeouts.add(callback),
        source_remove: id => timeouts.remove(id),
    },
    Clutter: {},
    Shell: {AppState: {STOPPED: 0}},
    Meta: {LaterType: {BEFORE_REDRAW: 0}, WindowType: {NORMAL: 0}},
    Main: {layoutManager},
    global: {
        display,
        workspace_manager: workspaceManager,
        get_window_actors: () => [],
        compositor: {get_laters: () => ({
            add: (_type, callback) => laters.add(callback),
            remove: id => laters.remove(id),
        })},
    },
});
const source = readFileSync(new URL('../dashIsolation.js', import.meta.url), 'utf8')
    .replace(/^import .*$/gm, '')
    .replace(/^export /gm, '');
const DashMonitorIsolation = vm.runInContext(`${source}\nDashMonitorIsolation`, context);

function setup() {
    const settings = new Signals();
    settings.get_boolean = () => true;
    const box = actor({get_children: () => []});
    const appSystem = {get_running: () => []};
    let redisplays = 0;
    let workAlive = true;
    const dash = actor({
        _appSystem: appSystem,
        _box: box.proxy,
        _redisplay() {},
        _queueRedisplay() {
            // Dash to Dock: Main.initializeDeferredWork() forgets the work
            // once the dash is destroyed.
            if (!workAlive)
                throw new Error('Invalid work id 8');
            redisplays++;
        },
    });
    const isolation = new DashMonitorIsolation(dash.proxy, settings, () => 0);
    return {
        isolation, settings, dash, box, appSystem,
        redisplays: () => redisplays,
        destroyDash() {
            workAlive = false;
            dash.target.destroy();
            box.target.destroy();
        },
    };
}

function assertReleased(what) {
    assert.equal(display.handlers.size, 0, `${what}: display handlers disconnected`);
    assert.equal(workspaceManager.handlers.size, 0, `${what}: workspace handlers disconnected`);
    assert.equal(layoutManager.handlers.size, 0, `${what}: layout handlers disconnected`);
    assert.equal(laters.pending.size, 0, `${what}: laters removed`);
    assert.equal(timeouts.pending.size, 0, `${what}: timeouts removed`);
}

// 1. Dash to Dock destroyed its dash first: destroy() completes without
//    touching it, and nothing is left connected.
{
    const t = setup();
    assert.ok(display.handlers.size > 0, 'isolation active');
    display.emit('window-entered-monitor');
    assert.equal(laters.pending.size, 1, 'refresh queued');
    t.destroyDash();
    assertReleased('dash destroyed');
    assert.equal(t.settings.handlers.size, 0, 'settings handlers disconnected');
    t.isolation.destroy();
    assertReleased('after destroy()');
}

// 2. A settings change after the dash died cannot reach it.
{
    const t = setup();
    t.destroyDash();
    t.settings.emit('changed::isolate-dock-monitors');
    t.isolation.destroy();
    assertReleased('settings changed after dash destroyed');
}

// 3. A live dash is still restored and redisplayed on destroy().
{
    const t = setup();
    const before = t.redisplays();
    t.isolation.destroy();
    assert.equal(t.dash.target._appSystem, t.appSystem, 'stock app system restored');
    assert.equal(t.redisplays(), before + 1, 'dash redisplayed');
    assert.equal(t.dash.target.handlers.size, 0, 'dash destroy handler disconnected');
    assert.equal(t.box.target.handlers.size, 0, 'box handlers disconnected');
    assertReleased('live dash');
}

console.log('dash-isolation-destroyed-dash: ok');
