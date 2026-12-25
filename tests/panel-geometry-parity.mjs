import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {distributePanelSections} from '../monitorPanelPolicy.js';

function methods(file, className, names, context) {
    const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    const body = source.slice(source.indexOf('class ' + className));
    return vm.runInContext('({' + names.map(name => {
        const start = body.indexOf('        ' + name + '(');
        assert.ok(start >= 0, name);
        const end = body.indexOf('\n        }', start) + 10;
        return body.slice(start, end);
    }).join(',') + '})', context);
}

class ActorBox {
    constructor(x1 = 0, y1 = 0, x2 = 0, y2 = 0) { Object.assign(this, {x1, y1, x2, y2}); }
    get_width() { return this.x2 - this.x1; }
    get_height() { return this.y2 - this.y1; }
}

class Actor {
    constructor(props = {}) {
        Object.assign(this, {margin_left: 0, margin_right: 0, margin_top: 0, margin_bottom: 0}, props);
        this.children = [];
        this.handlers = [];
    }
    add_child(child) { this.children.push(child); }
    set_size(width, height) { Object.assign(this, {width, height}); }
    get_allocation_box() { return new ActorBox(0, 0, this.width, this.height); }
    connectObject(...args) {
        const owner = args.pop();
        for (let i = 0; i < args.length; i += 2)
            this.handlers.push({signal: args[i], handler: args[i+1], owner});
    }
    disconnectObject(owner) { this.handlers = this.handlers.filter(h => h.owner !== owner); }
    connect(signal, handler) { this.handlers.push({signal, handler, id: 1}); return 1; }
    disconnect(id) { this.handlers = this.handlers.filter(h => h.id !== id); }
    emit(signal) { this.handlers.filter(h => h.signal === signal).forEach(h => h.handler()); }
    get_preferred_width() { return Array(2).fill(this.width + this.margin_left + this.margin_right); }
}
class Widget extends Actor {}
class Icon extends Widget {}
class Clone extends Actor {}

const context = vm.createContext({
    Clutter: {Actor, ActorBox, Clone, BinLayout: class {}, ActorAlign: {CENTER: 1, FILL: 2}},
    St: {Widget, Icon},
    GLib: {PRIORITY_DEFAULT: 0, timeout_add: () => 1, source_remove() {}},
    distributePanelSections,
});
const mirrorMethods = methods('mirroredIndicatorButton.js', 'MirroredIndicatorButton', [
    '_createAllocationMatchedClone', '_getActorAllocationSize', '_syncDirectIconCloneMargins',
    '_syncPanelOrientation', '_cleanup',
], context);

function createMirror(role, icon, vertical = false) {
    const button = Object.assign(new Widget(), mirrorMethods, {
        _role: role, _panel: {_vertical: vertical}, _sourceIndicator: new Widget(),
        _sourcePresenceChild: icon,
        _disconnectMirroredClockDisplay() {}, _disconnectLabelCopyBindings() {},
        _disconnectIconSyncSource() {}, _disconnectWorkspaceWindowSignals() {},
    });
    button._createAllocationMatchedClone(button, icon);
    return button;
}

// User's measured LogoMenu bounds: the allocation is 20x30 with a 1px
// margin on each side. The native button needs 46px, not the former 44px.
const logo = new Icon({width: 20, height: 30, margin_left: 1, margin_right: 1, margin_top: 1, margin_bottom: 1});
const logoMirror = createMirror('LogoMenu', logo);
const logoWrapper = logoMirror.children[0];
assert.ok(!(logoWrapper instanceof Widget), 'direct icon wrapper has no St theme to reset margins');
assert.equal(logoWrapper.width, 20, 'source allocation is preserved');
assert.equal(logoWrapper.height, 30);
assert.equal(logoWrapper.margin_top, 1);
assert.equal(logoWrapper.margin_bottom, 1);
assert.equal(logoWrapper.get_preferred_width()[1] + 24, 46, 'button includes both source margins');

// Brightness was missing the theme's 4px horizontal margins on both sides.
const brightness = new Icon({width: 28, height: 32, margin_left: 4, margin_right: 4});
const brightnessMirror = createMirror('DDCUtilBrightnessSlider', brightness);
const brightnessWrapper = brightnessMirror.children[0];
assert.equal(brightnessWrapper.get_preferred_width()[1] + 24, 60);
brightness.margin_left = 6;
brightness.emit('notify::margin-left');
assert.equal(brightnessWrapper.margin_left, 6, 'live source margin changes are mirrored');
brightnessMirror._panel._vertical = true;
brightnessMirror._syncPanelOrientation(true);
assert.equal(brightnessWrapper.margin_left, 0, 'side bars keep their compact geometry');
brightness.margin_left = 4;
brightness.emit('notify::margin-left');
assert.equal(brightnessWrapper.margin_left, 0, 'theme changes do not add horizontal margins to a side bar');
brightnessMirror._panel._vertical = false;
brightnessMirror._syncPanelOrientation(false);
assert.equal(brightnessWrapper.get_preferred_width()[1] + 24, 60);
brightnessMirror._cleanup();
assert.equal(brightness.handlers.length, 0, 'all margin and allocation listeners are released');
assert.equal(brightnessMirror._directIconClone, null);

// Preserve the already-working combined width of Tiling Shell, brightness
// and Quick Settings by eliminating their compensating +4/-8/+4 errors.
const css = readFileSync(new URL('../stylesheet.css', import.meta.url), 'utf8');
assert.match(css, /\.mm-static-icon-only-copy\s*\{\s*padding:\s*0;/);
assert.match(css, /\.multimonitor-panel-vertical \.mm-static-icon-only-copy\s*\{\s*padding:\s*0 2px;/);
assert.match(css, /\.mm-quick-settings-box\s*\{\s*padding:\s*0;/);
assert.doesNotMatch(css, /\.mm-quick-settings\s*\{/,
    'Quick Settings outer button inherits the native theme padding');
assert.equal((28 + 8 + 24) + brightnessWrapper.get_preferred_width()[1] + 24 + (147 + 24), 291);

const panelMethods = methods('mmpanel.js', 'MultiMonitorsPanel', ['vfunc_allocate'], context);
function section(min, natural) {
    return {get_preferred_width: () => [min, natural], get_preferred_height: () => [min, natural],
        allocate(box) { this.allocation = box; }};
}
const panel = Object.assign({}, panelMethods, {
    _settings: {}, _vertical: false,
    _leftBox: section(46, 46), _centerBox: section(227, 227), _rightBox: section(500, 500),
    set_allocation() {}, get_theme_node: () => ({get_content_box: box => box}),
});
panel.vfunc_allocate(new ActorBox(0, 0, 1920, 32));
assert.deepEqual(panel._centerBox.allocation, new ActorBox(847, 0, 1074, 32), 'match native GNOME clock rounding');
panel._centerBox = section(228, 228);
panel.vfunc_allocate(new ActorBox(0, 0, 1920, 32));
assert.deepEqual(panel._centerBox.allocation, new ActorBox(846, 0, 1074, 32), 'even widths stay centered');
panel._leftBox = section(180, 180);
panel._centerBox = section(90, 140);
panel._rightBox = section(200, 200);
panel.vfunc_allocate(new ActorBox(0, 0, 400, 32));
assert.deepEqual(panel._centerBox.allocation, new ActorBox(110, 0, 200, 32), 'crowded panels preserve available center space');
panel._vertical = true;
panel._leftBox = section(46, 46);
panel._centerBox = section(227, 227);
panel._rightBox = section(500, 500);
panel.vfunc_allocate(new ActorBox(0, 0, 32, 1920));
assert.deepEqual(panel._centerBox.allocation, new ActorBox(0, 500, 32, 1420), 'vertical allocation is unchanged');
console.log('Panel geometry parity checks passed');
