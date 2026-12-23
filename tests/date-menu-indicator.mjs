// Upstream's MessagesIndicator (built by DateMenuButton's _init) connects to
// 'notify::count' on every message tray source and never disconnects, while its
// 'destroy' handler clears _settings. Sources outlive our date menu copies, so a
// count change after a lock or monitor change threw "this._settings is null".
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../mmcalendar.js', import.meta.url), 'utf8');
const body = source.slice(source.indexOf('class MultiMonitorsDateMenuButton'));
const start = body.indexOf('        _mmCleanup(');
assert.ok(start >= 0, '_mmCleanup');
const end = body.indexOf('\n        }', start) + 10;
const context = vm.createContext({ DateMenu: { DateMenuButton: class {} }, MainRef: {} });
const { _mmCleanup } = vm.runInContext('({' + body.slice(start, end) + '})', context);

class MessagesIndicator {
    _settings = { get_boolean: () => true };
    _updateCount() { this._sync(); }
    _sync() { this._settings.get_boolean('show-banners'); }
}

const indicator = new MessagesIndicator();
const onCountChanged = indicator._updateCount.bind(indicator);
onCountChanged();

_mmCleanup.call({
    _indicator: indicator,
    _mmDisconnectEventSourceSignals() {},
    _mmDisconnectSingletonSignals() {},
    _cleanupClock() {},
});
indicator._settings = null;

assert.doesNotThrow(onCountChanged);
