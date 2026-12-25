import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../mirroredIndicatorButton.js', import.meta.url), 'utf8');
const body = source.slice(source.indexOf('class MirroredIndicatorButton'));
const main = {panel: {statusArea: {}}};
const context = vm.createContext({
    Main: main,
    St: {BoxLayout: class {}},
    sourceIsVisible: () => true,
});
const methods = vm.runInContext('({' + [
    '_initGenericIndicator', '_syncPanelOrientation', '_syncAppIndicatorButtonStyle', '_cleanup',
].map(name => {
    const start = body.indexOf('        ' + name + '(');
    assert.ok(start >= 0, name);
    const end = body.indexOf('\n        }', start) + 10;
    return body.slice(start, end);
}).join(',') + '})', context);

// AppIndicator's actual outer button styles in compact and regular modes.
const compactStyle = '-natural-hpadding: 10px';
class SourceButton {
    constructor(style) { this.style = style; this.handlers = []; }
    get_first_child() { return {}; }
    get_style() { return this.style; }
    connectObject(signal, callback, owner) {
        this.handlers.push({signal, callback, owner});
    }
    disconnectObject(owner) {
        this.handlers = this.handlers.filter(handler => handler.owner !== owner);
    }
    set_style(style) {
        this.style = style;
        for (const handler of this.handlers.filter(h => h.signal === 'notify::style'))
            handler.callback();
    }
}

function createMirror(role, sourceButton, vertical = false) {
    main.panel.statusArea[role] = sourceButton;
    const mirror = {
        ...methods,
        _role: role,
        _panel: {_vertical: vertical},
        style: null,
        set_style(style) { this.style = style; },
        _loadUnmappedAppIndicatorIcons() {},
        _createIndicatorClone() {},
        _setupSourcePresenceWatchers() {},
        _syncMirrorPresence() {},
        _disconnectMirroredClockDisplay() {},
        _disconnectLabelCopyBindings() {},
        _disconnectIconSyncSource() {},
        _disconnectWorkspaceWindowSignals() {},
    };
    mirror._initGenericIndicator(role);
    return mirror;
}

function orient(mirror, vertical) {
    mirror._panel._vertical = vertical;
    mirror._syncPanelOrientation(vertical);
}

const appIndicator = new SourceButton(compactStyle);
const mirror = createMirror('appindicator-discord', appIndicator);
assert.equal(mirror.style, compactStyle, 'mirror inherits compact mode at creation');
assert.ok(appIndicator.handlers.some(h => h.signal === 'notify::style' && h.owner === mirror));
appIndicator.set_style(null);
assert.equal(mirror.style, null, 'disabling compact mode restores default horizontal padding');
appIndicator.set_style(compactStyle);
assert.equal(mirror.style, compactStyle, 'enabling compact mode again updates the existing mirror');

orient(mirror, true);
assert.equal(mirror.style, null, 'side bars retain their own padding');
appIndicator.set_style(null);
appIndicator.set_style(compactStyle);
assert.equal(mirror.style, null, 'side bars ignore source padding changes');
orient(mirror, false);
assert.equal(mirror.style, compactStyle, 'returning to a horizontal bar restores current source style');

const sideMirror = createMirror('appindicator-discord', appIndicator, true);
assert.equal(sideMirror.style, null, 'a mirror created on a side bar starts without horizontal inline padding');
orient(sideMirror, false);
assert.equal(sideMirror.style, compactStyle);

const regular = new SourceButton(null);
const regularMirror = createMirror('appindicator-steam', regular);
assert.equal(regularMirror.style, null, 'regular mode uses native theme padding');
regular.set_style(compactStyle);
assert.equal(regularMirror.style, compactStyle);

const other = new SourceButton(compactStyle);
const otherMirror = createMirror('tilingshell', other);
assert.equal(otherMirror.style, null, 'unrelated indicators retain existing styling');
assert.ok(!other.handlers.some(h => h.signal === 'notify::style'));
orient(otherMirror, true);
orient(otherMirror, false);
assert.equal(otherMirror.style, null);

mirror._cleanup();
assert.ok(!appIndicator.handlers.some(h => h.owner === mirror), 'cleanup releases owned style listener');
appIndicator.set_style(null);
assert.equal(mirror.style, compactStyle, 'changing the source after cleanup must not update the retired mirror');
assert.equal(sideMirror.style, null, 'another live mirror continues to receive updates');
sideMirror._cleanup();
regularMirror._cleanup();
otherMirror._cleanup();
console.log('AppIndicator compact mode, orientation, and style listener lifecycle checks passed');
