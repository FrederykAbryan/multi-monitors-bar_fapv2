// The Alt+Tab mirror must be gone, with every handler released, both when the
// switcher closes and when the extension is disabled while it is open. GNOME's
// popup destroys its list from its own 'destroy' handler, before any handler we
// add, so touching the list after that logged "already disposed" on each close.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

class Emitter {
    handlers = [];
    connectObject(...args) {
        const owner = args.pop();
        for (let i = 0; i < args.length; i += 2)
            this.handlers.push({name: args[i], callback: args[i + 1], owner});
    }
    connect(name, callback) { this.handlers.push({name, callback}); }
    disconnectObject(owner) {
        assert.ok(!this.disposed, 'disconnect from a disposed object');
        this.handlers = this.handlers.filter(h => h.owner !== owner);
    }
    emit(name, ...args) {
        for (const h of [...this.handlers]) {
            if (h.name === name)
                h.callback(this, ...args);
        }
    }
    owned() { return this.handlers.filter(h => h.owner).length; }
}

class Actor extends Emitter {
    x = 0; y = 0; width = 200; height = 100; opacity = 255;
    constructor(props) { super(); Object.assign(this, props); }
    get_size() {
        assert.ok(!this.disposed, 'read of a disposed actor');
        return [this.width, this.height];
    }
    get_position() { return [this.x, this.y]; }
    get_transformed_position() { return [this.x, this.y]; }
    get_transformed_size() { return [this.width, this.height]; }
    set_size(width, height) { Object.assign(this, {width, height}); }
    set_position(x, y) { Object.assign(this, {x, y}); }
    get_theme_node() { return {get_padding: () => 0}; }
    get_stage() { return {}; }
    destroy() {
        if (this.disposed)
            return;
        this.emit('destroy');
        this.handlers = [];
        uiGroup.delete(this);
        this.disposed = true;
    }
}

const uiGroup = new Set();
class SwitcherPopup extends Actor {
    constructor() {
        super();
        this._switcherList = new Actor({
            x: 860, y: 490, _items: [new Actor({x: 860, y: 490, width: 100}), new Actor({x: 960, y: 490, width: 100})],
            _itemActivated(index) { this.activated = index; },
        });
        // Like GNOME: connected first, and takes the list and strip with it.
        this.connect('destroy', () => {
            this._thumbnails?.destroy();
            this._switcherList.destroy();
        });
    }
    show() {
        this.vfunc_allocate(null);
        return true;
    }
    vfunc_allocate(_box) { this.shownOn = layoutManager.primaryMonitor; }
    _isActorOutside() { return true; }
}
class AppSwitcherPopup extends SwitcherPopup {
    _createThumbnails() { this._thumbnails = new Actor({x: 900, y: 600, _items: []}); }
}
class WindowSwitcherPopup extends SwitcherPopup {}

const layoutManager = Object.assign(new Emitter(), {
    primaryIndex: 0,
    monitors: [{x: 0, y: 0, width: 1920, height: 1080}, {x: 1920, y: 0, width: 1280, height: 1024}],
});
layoutManager.primaryMonitor = layoutManager.monitors[0];
let enabled = true;
let activeOnly = false;
let currentMonitor = 1;
let pointer = [0, 0];
class InjectionManager {
    saved = [];
    overrideMethod(proto, name, create) {
        const original = proto[name];
        this.saved.push([proto, name, original]);
        proto[name] = create(original);
    }
    clear() {
        for (const [proto, name, original] of this.saved.reverse())
            proto[name] = original;
    }
}
const source = readFileSync(new URL('../altTabPatch.js', import.meta.url), 'utf8');
const {patchAltTab, unpatchAltTab} = vm.runInNewContext(
    `${source.replace(/^import .*$/gm, '').replace(/^export /gm, '')}\n({patchAltTab, unpatchAltTab})`, {
        Clutter: {Clone: Actor, EVENT_PROPAGATE: false, EVENT_STOP: true},
        St: {Side: {LEFT: 0}},
        Main: {layoutManager, uiGroup: {add_child: a => uiGroup.add(a), set_child_above_sibling() {}}},
        AltTab: {AppSwitcherPopup, WindowSwitcherPopup},
        SwitcherPopup: {SwitcherPopup},
        InjectionManager,
        global: {get_pointer: () => pointer, display: {get_current_monitor: () => currentMonitor}},
    });
const settings = {get_boolean: key => key === 'alt-tab-on-active-monitor' ? activeOnly : enabled};

function assertReleased(what) {
    assert.equal(uiGroup.size, 0, `${what}: no copy left on screen`);
    assert.equal(layoutManager.handlers.length, 0, `${what}: monitor handler released`);
}

patchAltTab(settings);

// Closing the switcher, with and without a thumbnail strip.
for (const strip of [false, true]) {
    const popup = new AppSwitcherPopup();
    popup.show();
    assert.equal(uiGroup.size, 1);
    if (strip) {
        popup._createThumbnails();
        assert.equal(uiGroup.size, 2, 'the thumbnail strip is mirrored');
    }
    popup.destroy();
    assertReleased(`close, strip=${strip}`);
    assert.equal(popup._mmMirror, null);
}

// The strip can go away while the switcher stays open.
{
    const popup = new AppSwitcherPopup();
    popup.show();
    popup._createThumbnails();
    popup._thumbnails.destroy();
    popup._thumbnails = null;
    assert.equal(uiGroup.size, 1, 'only the strip copy is removed');
    popup._createThumbnails();
    layoutManager.emit('monitors-changed');
    assert.equal(uiGroup.size, 2, 'copies are rebuilt when monitors change');
    popup.destroy();
    assertReleased('close after rebuild');
}

// A click on a copy selects the item underneath.
{
    const popup = new WindowSwitcherPopup();
    popup.show();
    const [clone] = uiGroup;
    pointer = [clone.x + 150, clone.y + 50];
    assert.equal(popup._isActorOutside(null), false);
    popup.emit('button-press-event', {get_coords: () => pointer});
    assert.equal(popup._switcherList.activated, 1);
    popup.destroy();
    assertReleased('close after click');
}

// Disabling while the switcher is open removes the copy at once and leaves
// GNOME's own popup working.
{
    const popup = new AppSwitcherPopup();
    popup.show();
    popup._createThumbnails();
    unpatchAltTab();
    assertReleased('disabled while open');
    assert.equal(popup.owned() + popup._switcherList.owned() + popup._thumbnails.owned(), 0);
    assert.ok(!popup.disposed && !popup._switcherList.disposed);
    popup.destroy();
}

// Active monitor only: GNOME's popup moves there and nothing is mirrored.
patchAltTab(settings);
activeOnly = true;
for (const Popup of [AppSwitcherPopup, WindowSwitcherPopup]) {
    const popup = new Popup();
    popup.show();
    assert.equal(popup.shownOn, layoutManager.monitors[1], 'shown on the active monitor');
    assert.equal(layoutManager.primaryMonitor, layoutManager.monitors[0], 'primary monitor restored');
    assert.equal(uiGroup.size, 0, 'no copies in this mode');
    currentMonitor = 0;
    popup.vfunc_allocate(null);
    assert.equal(popup.shownOn, layoutManager.monitors[1], 'stays put when the pointer moves');
    currentMonitor = 1;
    const unplugged = layoutManager.monitors.pop();
    popup.vfunc_allocate(null);
    assert.equal(popup.shownOn, layoutManager.monitors[0], 'falls back to the primary monitor');
    layoutManager.monitors.push(unplugged);
    popup.destroy();
}
activeOnly = false;
unpatchAltTab();

// Switched off in the settings: nothing is mirrored.
enabled = false;
patchAltTab(settings);
const plain = new WindowSwitcherPopup();
plain.show();
assert.equal(plain.shownOn, layoutManager.monitors[0], 'default stays on the primary monitor');
assert.equal(uiGroup.size, 0);
plain.destroy();
unpatchAltTab();

console.log('alt-tab-mirror: ok');
