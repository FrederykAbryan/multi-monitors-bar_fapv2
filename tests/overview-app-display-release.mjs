import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../mmoverview.js', import.meta.url), 'utf8');
const start = source.indexOf('        _releaseNativeAppDisplay(appDisplay) {');
assert.ok(start >= 0);
const end = source.indexOf('\n        _refreshNativeAppDisplay()', start);

// Main.overview keeps the 'hidden' handler that GNOME's AppDisplay connects
// once its first redisplay has run.
const overviewHandlers = new Map();
const Main = {
    overview: {
        connect(name, callback) {
            const id = overviewHandlers.size + 1;
            overviewHandlers.set(id, { name, callback });
            return id;
        },
        disconnect(id) { assert.ok(overviewHandlers.delete(id), 'disconnect only a live handler'); },
        emit(name) {
            for (const handler of overviewHandlers.values()) {
                if (handler.name === name)
                    handler.callback();
            }
        },
    },
};
const manager = vm.runInNewContext(`({${source.slice(start, end)}})`, { Main });

// Model a GNOME AppDisplay whose grid was disposed with it. Any method that
// reaches the grid throws, like GJS does for a disposed object.
function makeAppDisplay() {
    const appDisplay = {
        disposed: false,
        _grid: {
            get nPages() {
                if (appDisplay.disposed)
                    throw new TypeError('can\'t access property "nPages" of null');
                return 1;
            },
        },
        _redisplay() { return this._grid.nPages; },
        _savePages() { return this._grid.nPages; },
        goToPage(_page) { return this._grid.nPages; },
    };
    appDisplay._overviewHiddenId = Main.overview.connect('hidden', () => appDisplay.goToPage(0));
    return appDisplay;
}

// The handlers GNOME never disconnects: PageManager 'layout-changed' (fired by
// any 'app-picker-layout' change) and a folder icon's 'apps-changed'.
const layoutChanged = appDisplay => () => appDisplay._redisplay();
const folderAppsChanged = appDisplay => () => {
    appDisplay._redisplay();
    appDisplay._savePages();
};

// Without the release, a destroyed AppDisplay still reacts and hits its grid.
// These are the errors from the issue, so this check proves the test can fail.
const leaked = makeAppDisplay();
leaked.disposed = true;
assert.throws(layoutChanged(leaked), /nPages/);
assert.throws(folderAppsChanged(leaked), /nPages/);
assert.throws(() => Main.overview.emit('hidden'), /nPages/);
Main.overview.disconnect(leaked._overviewHiddenId);

// After the release, the same events must not reach the disposed grid, so a
// dash drop or closing the overview after an unlock works again.
const released = makeAppDisplay();
manager._releaseNativeAppDisplay(released);
released.disposed = true;
assert.doesNotThrow(layoutChanged(released));
assert.doesNotThrow(folderAppsChanged(released));
assert.equal(overviewHandlers.size, 0, "the 'hidden' handler on Main.overview is disconnected");
assert.equal(released._overviewHiddenId, 0);
assert.doesNotThrow(() => Main.overview.emit('hidden'));

// An AppDisplay destroyed before its first redisplay has no 'hidden' handler yet.
const early = makeAppDisplay();
Main.overview.disconnect(early._overviewHiddenId);
early._overviewHiddenId = 0;
assert.doesNotThrow(() => manager._releaseNativeAppDisplay(early));

// The overview must call the release from the AppDisplay's own 'destroy' signal,
// because the overview can be torn down from C code without destroy() running.
assert.match(source, /this\._appDisplay\.connect\('destroy', actor => this\._releaseNativeAppDisplay\(actor\)\)/);

console.log('overview-app-display-release: ok');
