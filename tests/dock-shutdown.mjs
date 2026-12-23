// Issue #70: at logout GNOME Shell disposes the dock's actors (bin, edge and
// the borrowed Shell dash) from C, without our destroy() ever running, then
// spins a nested main loop in its 'shutdown' handler. Handlers on long-lived
// objects and pending sources fired there and read the disposed actors:
// "Object St.Bin ..., has been already disposed". Every actor here records
// any access once disposed; teardown must leave none.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const RAW = Symbol('raw');
const raw = object => object?.[RAW] ?? object;
const violations = [];

class Signals {
    handlers = new Map();
    nextId = 1;
    connect(name, callback) {
        const id = this.nextId++;
        this.handlers.set(id, {name, callback});
        return id;
    }
    disconnect(id) {
        assert.ok(raw(this).handlers.delete(id), `Unknown signal ${id}`);
    }
    connectObject(...args) {
        const owner = args.pop();
        for (let i = 0; i < args.length; i += 2) {
            const id = this.connect(args[i], args[i + 1]);
            (raw(owner).owned ??= []).push([this, id]);
        }
    }
    disconnectObject(owner) {
        const target = raw(owner);
        target.owned = (target.owned ?? []).filter(([emitter, id]) => {
            if (raw(emitter) !== raw(this))
                return true;
            // GJS already dropped the handlers of a disposed emitter.
            raw(this).handlers.delete(id);
            return false;
        });
    }
    emit(name, ...args) {
        for (const handler of [...raw(this).handlers.values()]) {
            if (handler.name === name)
                handler.callback(this, ...args);
        }
    }
    count() { return raw(this).handlers.size; }
}

// An actor proxy: GJS logs (and Shell may abort on) any access to an actor
// after it was disposed. Record those instead.
class Actor extends Signals {
    children = [];
    visible = true;
    opacity = 255;
    x = 0; y = 0; width = 0; height = 0;
    translation_x = 0; translation_y = 0;
    constructor(properties = {}) {
        super();
        Object.assign(this, properties);
        const record = (op, target, key) => {
            if (target.disposed && typeof key === 'string')
                violations.push(`${op} ${target.label ?? target.name ?? 'actor'}.${key}`);
        };
        return new Proxy(this, {
            get(target, key, receiver) {
                if (key === RAW)
                    return target;
                record('read', target, key);
                return Reflect.get(target, key, receiver);
            },
            set(target, key, value, receiver) {
                record('write', target, key);
                return Reflect.set(target, key, value, receiver);
            },
        });
    }
    set_child(child) { this.add_child(child); }
    add_child(child) {
        assert.ok(!raw(child).parent, 'child already has a parent');
        this.children.push(child);
        raw(child).parent = this;
    }
    remove_child(child) {
        assert.equal(raw(child).parent, this);
        this.children.splice(this.children.indexOf(child), 1);
        raw(child).parent = null;
    }
    insert_child_at_index(child, index) {
        this.add_child(child);
        this.children.pop();
        this.children.splice(index, 0, child);
    }
    get_parent() { return this.parent; }
    get_children() { return this.children; }
    contains(actor) { return this === actor || this.children.some(c => c.contains(actor)); }
    set_size(width, height) { Object.assign(this, {width, height}); }
    set_position(x, y) { Object.assign(this, {x, y}); }
    show() { this.visible = true; }
    hide() { this.visible = false; }
    queue_relayout() {}
    remove_all_transitions() {}
    remove_transition() {}
    ease(options) {
        // Animations end at once; a disposed actor stops them unfinished.
        const {duration, mode, onComplete, ...properties} = options;
        Object.assign(this, properties);
        onComplete?.();
    }
    // Clutter's dispose: 'destroy' handlers run while the actor is alive
    // (RUN_CLEANUP), then the children go, then the actor is dead.
    _dispose() {
        const self = raw(this);
        if (self.disposed || self.disposing)
            return;
        self.disposing = true;
        this.emit('destroy');
        for (const [emitter, id] of self.owned ?? [])
            raw(emitter).handlers.delete(id);
        for (const child of [...self.children])
            child._dispose();
        self.parent?.remove_child(this);
        self.handlers.clear();
        self.disposed = true;
    }
    // JS destroy(): unparent, then dispose.
    destroy() {
        raw(this).parent?.remove_child(this);
        this._dispose();
    }
}

class Dash extends Actor {
    populated = false;
    _redisplay() { this.populated = true; }
    _queueRedisplay() {}
    styleClasses = new Set();
    has_style_class_name(name) { return this.styleClasses.has(name); }
    add_style_class_name(name) { this.styleClasses.add(name); }
    remove_style_class_name(name) { this.styleClasses.delete(name); }
    get_preferred_height() { return [80, 80]; }
    get_preferred_width() { return [100, 600]; }
    setMaxSize() {}
    constructor(properties = {}) {
        super(properties);
        // Children of the dash, so they are disposed with it.
        this._box = new Actor({label: 'dash._box', clip_to_allocation: true});
        this._background = Object.assign(new Actor({label: 'dash._background'}), {
            add_effect_with_name() {},
            remove_effect() {},
        });
        this.showAppsButton = new Actor({label: 'showAppsButton', checked: false});
        for (const child of [this._box, this._background, this.showAppsButton])
            this.add_child(child);
    }
}

// Main loop: timeouts and laters fire only when the test runs them.
let nextSourceId = 1;
const sources = new Map();
const timelines = new Set();
class Timeline extends Signals {
    start() { timelines.add(this); }
    stop() { timelines.delete(this); }
    get_delta() { return 16; }
}
const GLib = {
    PRIORITY_DEFAULT: 0, SOURCE_REMOVE: false, SOURCE_CONTINUE: true,
    get_monotonic_time: () => 0,
    timeout_add(_priority, _delay, callback) {
        const id = nextSourceId++;
        sources.set(id, callback);
        return id;
    },
    source_remove(id) { assert.ok(sources.delete(id), `Unknown source ${id}`); },
};
function runMainLoop() {
    // Run every pending source once, as the shell's nested loop would.
    for (const [id, callback] of [...sources]) {
        if (sources.has(id) && !callback())
            sources.delete(id);
    }
    for (const timeline of [...timelines])
        timeline.emit('new-frame');
}

const monitor = {x: 1920, y: 0, width: 1920, height: 1080};
const settings = new Signals();
settings.get_boolean = key => ({'reveal-dock-on-hover': true, 'dock-magnification': true})[key];
const stateAdjustment = Object.assign(new Signals(), {value: 0});
const chrome = new Actor({label: 'chrome'});
const Main = {
    overview: Object.assign(new Signals(), {
        visible: false, animationInProgress: false,
        _overview: {controls: {_stateAdjustment: stateAdjustment}},
    }),
    sessionMode: Object.assign(new Signals(), {currentMode: 'user', isLocked: false}),
    layoutManager: Object.assign(new Signals(), {
        monitors: [monitor],
        overviewGroup: new Actor({label: 'overviewGroup'}),
        addChrome(actor) { chrome.add_child(actor); },
        removeChrome(actor) { chrome.remove_child(actor); },
    }),
};
const display = Object.assign(new Signals(), {focus_window: null});
const stage = Object.assign(new Signals(), {get_key_focus: () => null});
const context = vm.createContext({
    Gio: {Settings: class extends Signals {
        get_string() { return 'prefer-dark'; }
        get_boolean() { return true; }
    }},
    Shell: {BlurMode: {BACKGROUND: 1}, BlurEffect: class {
        constructor(properties) { Object.assign(this, properties); }
    }},
    St: {Bin: Actor, Widget: Actor, ThemeContext: {get_for_stage: () => ({scale_factor: 1})}},
    Clutter: {Timeline, ActorAlign: {CENTER: 1, END: 2}, EVENT_PROPAGATE: false,
        AnimationMode: {EASE_IN_OUT_CUBIC: 1, EASE_OUT_SINE: 2}},
    GLib, Main,
    DashModule: {Dash},
    OverviewControls: {ControlsState: {WINDOW_PICKER: 1, APP_GRID: 2}},
    DashIsolation: {DashMonitorIsolation: class {
        constructor(dash) { this.dash = dash; }
        destroy() { this.dash.disconnectObject?.(this); }
    }},
    Meta: {LaterType: {BEFORE_REDRAW: 0}},
    global: {
        display, stage,
        get_pointer: () => [monitor.x + 960, monitor.height - 5],
        compositor: {get_laters: () => ({
            add: (_type, callback) => GLib.timeout_add(0, 0, callback),
            remove: id => GLib.source_remove(id),
        })},
    },
});
const source = readFileSync(new URL('../mmdock.js', import.meta.url), 'utf8');
const Dock = vm.runInContext(source.replace(/^import .*;\n/gm, '')
    .replace('export class MultiMonitorsDock', 'class MultiMonitorsDock') +
    '\nMultiMonitorsDock;', context);

const longLived = {settings, stateAdjustment, display, stage,
    overview: Main.overview, sessionMode: Main.sessionMode};
const baseline = Object.fromEntries(Object.entries(longLived).map(([k, e]) => [k, e.count()]));

function label(dock) {
    raw(dock._bin).label = 'bin';
    raw(dock._edge).label = 'edge';
    raw(dock._slide).label = 'slide';
}

// Everything that can still run inside the shell's nested 'shutdown' loop.
function shutdownStorm(dock) {
    display.focus_window = {};
    display.emit('notify::focus-window');
    display.emit('in-fullscreen-changed');
    Main.sessionMode.emit('updated');
    settings.emit('changed::reveal-dock-on-hover');
    settings.emit('changed::dock-magnification');
    Main.overview.emit('showing');
    Main.overview.emit('hiding');
    Main.overview.emit('hidden');
    stateAdjustment.value = 2;
    stateAdjustment.emit('notify::value');
    Main.layoutManager.emit('startup-complete');
    stage.emit('captured-event', {type: () => 0});
    runMainLoop();
    runMainLoop();
    // monitors-changed during teardown.
    dock.updateMonitor(monitor);
    display.focus_window = null;
    stateAdjustment.value = 0;
}

function assertReleased(name) {
    assert.deepEqual([...new Set(violations)], [], `${name}: no access to disposed actors`);
    assert.equal(sources.size, 0, `${name}: no pending timeout or later`);
    assert.equal(timelines.size, 0, `${name}: no running timeline`);
    for (const [key, emitter] of Object.entries(longLived))
        assert.equal(emitter.count(), baseline[key], `${name}: no handler left on ${key}`);
}

function reveal(dock) {
    raw(dock._edge).emit('enter-event');
    assert.ok(raw(dock._bin).visible, 'dock revealed');
    assert.ok(raw(dock)._hideTimeoutId, 'hide poll pending');
}

// --- An extended-monitor dock: the stage teardown disposes bin and edge. ---
{
    const dock = new Dock(monitor, settings);
    label(dock);
    reveal(dock);
    dock._queuePositionUpdate();
    dock._dismissDock(); // arms the rearm poll and stage motion watcher
    assert.ok(dock._rearmTimeoutId, 'rearm poll pending');
    dock._startMagnificationAnimation();
    assert.equal(timelines.size, 1);

    const [bin, edge] = [raw(dock._bin), raw(dock._edge)];
    edge._dispose();
    bin._dispose(); // with the slide and our own dash inside it
    assert.equal(dock._bin, null, 'the dock let go of its actors');
    shutdownStorm(dock);
    assertReleased('extended dock, bin disposed from C');

    dock.destroy(); // a late disable() must not touch the dead actors either
    assertReleased('extended dock, destroy() after disposal');
    console.log('Extended dock teardown checks passed');
}

// --- The primary dock, revealed: the borrowed Shell dash sits in our bin. ---
const nativeParent = new Actor({label: 'nativeParent'});
{
    const nativeDash = new Dash({label: 'nativeDash'});
    nativeParent.add_child(nativeDash);
    const dock = new Dock(monitor, settings, {showInOverview: false, nativeDash});
    label(dock);
    reveal(dock);
    assert.equal(raw(nativeDash).parent, raw(dock)._slide, 'dash borrowed into the bin');

    const [bin, edge] = [raw(dock._bin), raw(dock._edge)];
    bin._dispose(); // takes the borrowed dash down with it
    edge._dispose();
    assert.ok(raw(nativeDash).disposed);
    shutdownStorm(dock);
    assertReleased('revealed primary dock');
    dock.destroy();
    assertReleased('revealed primary dock, destroy() after disposal');
    console.log('Revealed primary dock teardown checks passed');
}

// --- The primary dock at rest: Overview's dash is disposed first. ----------
{
    let lost = 0;
    const nativeDash = new Dash({label: 'nativeDash'});
    nativeParent.add_child(nativeDash);
    const dock = new Dock(monitor, settings, {showInOverview: false, nativeDash, onLost: () => lost++});
    label(dock);
    dock._queuePositionUpdate();
    const [bin, edge] = [raw(dock._bin), raw(dock._edge)];

    raw(nativeDash)._dispose();
    assert.ok(bin.disposed, 'losing the borrowed dash takes the bin down');
    assert.ok(edge.disposed, 'no reactive edge strip is left on the screen');
    assert.ok(!chrome.get_children().length, 'no chrome is left behind');
    assert.equal(lost, 1, 'the owner is told once');
    shutdownStorm(dock);
    assertReleased('primary dock, dash disposed first');
    dock.destroy();
    assertReleased('primary dock, destroy() after the dash was disposed');
    console.log('Primary dock with dash disposed first checks passed');
}

// --- Dash to Dock destroys the dash while our dock is showing it. ----------
{
    const nativeDash = new Dash({label: 'nativeDash'});
    nativeParent.add_child(nativeDash);
    const dock = new Dock(monitor, settings, {showInOverview: false, nativeDash});
    label(dock);
    reveal(dock);
    const [bin, edge, slide] = [raw(dock._bin), raw(dock._edge), dock._slide];
    nativeDash.connect('destroy', () => assert.notEqual(raw(nativeDash).parent, slide,
        'the dying dash left the bin before the bin was destroyed'));

    raw(nativeDash)._dispose();
    assert.ok(bin.disposed && edge.disposed, 'the revealed dock is taken down');
    shutdownStorm(dock);
    assertReleased('revealed primary dock, dash disposed');
    console.log('Revealed dock with dash disposed checks passed');
}

// --- Normal destroy() still releases everything and returns the dash. -----
{
    const nativeDash = new Dash({label: 'nativeDash'});
    nativeParent.add_child(nativeDash);
    const dashHandlers = nativeDash.count();
    const dock = new Dock(monitor, settings, {showInOverview: false, nativeDash});
    label(dock);
    reveal(dock);
    dock._queuePositionUpdate();
    dock.destroy();
    assert.equal(raw(nativeDash).parent, nativeParent, 'borrowed dash returned to Overview');
    assert.ok(!raw(nativeDash).disposed, 'borrowed dash survives the dock');
    assert.equal(nativeDash.count(), dashHandlers, 'no handler left on the borrowed dash');
    assertReleased('primary dock, normal destroy');

    const extended = new Dock(monitor, settings);
    reveal(extended);
    extended.destroy();
    assertReleased('extended dock, normal destroy');
    console.log('Normal destroy checks passed');
}
