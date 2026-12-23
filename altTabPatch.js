/*
Copyright (C) 2025-2026  Frederyk Abryan Palinoan

This program is free software; you can redistribute it and/or
modify it under the terms of the GNU General Public License
as published by the Free Software Foundation; either version 2
of the License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program; if not, visit https://www.gnu.org/licenses/.
*/

// Show the Alt+Tab switcher on every monitor instead of only the primary one.
//
// GNOME Shell's SwitcherPopup is a stage-sized actor whose single child, the
// switcher list, is allocated centred on the primary monitor. We leave that
// untouched and add a live Clutter.Clone of the list, centred on each other
// monitor. Because it is a clone, selection highlight, scrolling and item
// removal follow the real list for free. The window-thumbnail strip that
// Alt+` shows under the list is cloned the same way, at the same offset.
// Keyboard handling stays on the real popup; clicks on a clone are mapped
// back to the item underneath.
//
// Alternatively, show the real popup only on the active monitor (the one with
// the pointer, like the screenshot tools). There are no clones in that mode.

import Clutter from 'gi://Clutter';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as AltTab from 'resource:///org/gnome/shell/ui/altTab.js';
import * as SwitcherPopup from 'resource:///org/gnome/shell/ui/switcherPopup.js';
import { InjectionManager } from 'resource:///org/gnome/shell/extensions/extension.js';

export const ALT_TAB_ON_ALL_MONITORS_ID = 'alt-tab-on-all-monitors';
export const ALT_TAB_ON_ACTIVE_MONITOR_ID = 'alt-tab-on-active-monitor';

let _injectionManager = null;
// Mirrors of the switchers that are open now, so disabling removes them too.
const _mirrors = new Set();

function _isMirrored(popup) {
	return popup instanceof AltTab.AppSwitcherPopup ||
		popup instanceof AltTab.WindowSwitcherPopup;
}

class SwitcherMirror {
	constructor(popup) {
		this._popup = popup;
		this._list = popup._switcherList;
		this._clones = [];
		// Window-thumbnail strips (Alt+`) come and go while the popup is open.
		// Maps each strip actor to its clones.
		this._thumbs = new Map();
		_mirrors.add(this);

		// The popup destroys its list before our own handlers on the popup's
		// 'destroy' run, so tear down from the list, while both still exist.
		this._list.connectObject(
			'notify::allocation', () => this._layout(),
			'destroy', () => this.destroy(),
			this);
		popup.connectObject(
			'notify::opacity', () => this._syncOpacity(),
			'button-press-event', (_actor, event) => this._onButtonPress(event),
			this);
		Main.layoutManager.connectObject('monitors-changed', () => this._rebuild(), this);

		this._rebuild();
		if (popup._thumbnails)
			this.addThumbnails(popup._thumbnails);
	}

	_secondaryMonitors() {
		const primary = Main.layoutManager.primaryIndex;
		return Main.layoutManager.monitors.filter((_monitor, index) => index !== primary);
	}

	_makeClone(source, monitor) {
		const clone = new Clutter.Clone({source, opacity: this._popup.opacity});
		clone._mmMonitor = monitor;
		clone._mmSource = source;
		clone._mmScale = 1;
		Main.uiGroup.add_child(clone);
		Main.uiGroup.set_child_above_sibling(clone, this._popup);
		return clone;
	}

	_rebuild() {
		for (const clone of this._allClones())
			clone.destroy();
		const monitors = this._secondaryMonitors();
		this._clones = monitors.map(monitor => this._makeClone(this._list, monitor));
		for (const actor of this._thumbs.keys())
			this._thumbs.set(actor, monitors.map(monitor => this._makeClone(actor, monitor)));
		this._layout();
	}

	_allClones() {
		return [...this._clones, ...[...this._thumbs.values()].flat()];
	}

	addThumbnails(actor) {
		if (!actor || this._thumbs.has(actor))
			return;
		this._thumbs.set(actor,
			this._secondaryMonitors().map(monitor => this._makeClone(actor, monitor)));
		actor.connectObject(
			'notify::allocation', () => this._layout(),
			'destroy', () => this._removeThumbnails(actor),
			this);
		this._layout();
	}

	_removeThumbnails(actor) {
		actor.disconnectObject(this);
		for (const clone of this._thumbs.get(actor))
			clone.destroy();
		this._thumbs.delete(actor);
	}

	_syncOpacity() {
		for (const clone of this._allClones())
			clone.opacity = this._popup.opacity;
	}

	// Scale is uniform and only ever shrinks, so a list sized for a large
	// primary monitor still fits on a smaller secondary one.
	_layout() {
		const [width, height] = this._list.get_size();
		if (width <= 0 || height <= 0)
			return;

		const padding = this._popup.get_theme_node().get_padding(St.Side.LEFT) * 2;
		for (const clone of this._clones) {
			const monitor = clone._mmMonitor;
			const scale = Math.min(1, Math.max(0.1, (monitor.width - padding) / width));
			const cloneWidth = Math.floor(width * scale);
			const cloneHeight = Math.floor(height * scale);
			clone._mmScale = scale;
			clone.set_size(cloneWidth, cloneHeight);
			clone.set_position(
				monitor.x + Math.floor((monitor.width - cloneWidth) / 2),
				monitor.y + Math.floor((monitor.height - cloneHeight) / 2));
		}

		// A thumbnail strip keeps the offset from the list that it has on the
		// primary monitor, scaled like the list clone and kept on its monitor.
		const [listX, listY] = this._list.get_transformed_position();
		for (const [actor, clones] of this._thumbs) {
			const [width_, height_] = actor.get_size();
			if (width_ <= 0 || height_ <= 0)
				continue;
			const [actorX, actorY] = actor.get_transformed_position();
			for (const clone of clones) {
				const base = this._clones.find(c => c._mmMonitor === clone._mmMonitor);
				if (!base)
					continue;
				const monitor = clone._mmMonitor;
				const scale = base._mmScale;
				const cloneWidth = Math.floor(width_ * scale);
				const cloneHeight = Math.floor(height_ * scale);
				const [baseX, baseY] = base.get_position();
				const x = baseX + (actorX - listX) * scale;
				const y = baseY + (actorY - listY) * scale;
				clone._mmScale = scale;
				clone.set_size(cloneWidth, cloneHeight);
				clone.set_position(
					Math.floor(Math.max(monitor.x, Math.min(x, monitor.x + monitor.width - cloneWidth))),
					Math.floor(Math.min(y, monitor.y + monitor.height - cloneHeight)));
			}
		}
	}

	_cloneAt(x, y) {
		return this._allClones().find(clone => {
			const [cx, cy] = clone.get_position();
			const [cw, ch] = clone.get_size();
			return x >= cx && x < cx + cw && y >= cy && y < cy + ch;
		}) ?? null;
	}

	containsPoint(x, y) {
		return this._cloneAt(x, y) !== null;
	}

	// The modal grab only delivers events to the popup's subtree, so clones
	// cannot be reactive themselves. The stage-sized popup receives the click
	// instead; map it into the source actor's coordinates and find the item.
	_onButtonPress(event) {
		const [x, y] = event.get_coords();
		const clone = this._cloneAt(x, y);
		if (!clone)
			return Clutter.EVENT_PROPAGATE;

		const source = clone._mmSource;
		const [cx, cy] = clone.get_position();
		const [ox, oy] = source.get_transformed_position();
		const sx = ox + (x - cx) / clone._mmScale;
		const sy = oy + (y - cy) / clone._mmScale;

		const items = source._items ?? [];
		const index = items.findIndex(item => {
			const [ix, iy] = item.get_transformed_position();
			const [iw, ih] = item.get_transformed_size();
			return sx >= ix && sx < ix + iw && sy >= iy && sy < iy + ih;
		});
		if (index >= 0)
			source._itemActivated(index);
		return Clutter.EVENT_STOP;
	}

	destroy() {
		_mirrors.delete(this);
		Main.layoutManager.disconnectObject(this);
		this._list.disconnectObject(this);
		this._popup.disconnectObject(this);
		for (const actor of [...this._thumbs.keys()])
			this._removeThumbnails(actor);
		for (const clone of this._clones)
			clone.destroy();
		this._clones = [];
		this._popup._mmMirror = null;
		this._popup = null;
		this._list = null;
	}
}

export function patchAltTab(settings) {
	if (_injectionManager)
		return;

	_injectionManager = new InjectionManager();
	const proto = SwitcherPopup.SwitcherPopup.prototype;

	_injectionManager.overrideMethod(proto, 'show', original => {
		return function (...args) {
			const onActive = settings.get_boolean(ALT_TAB_ON_ACTIVE_MONITOR_ID);
			// Decide once, before show() allocates the popup, so it does not
			// jump when the pointer moves to another monitor.
			if (onActive && _isMirrored(this))
				this._mmMonitorIndex = global.display.get_current_monitor();
			const shown = original.apply(this, args);
			// show() can finish and destroy the popup straight away when Alt was
			// already released, so only mirror a popup that is still alive.
			if (shown && !onActive && !this._mmMirror && _isMirrored(this) && this._switcherList &&
				settings.get_boolean(ALT_TAB_ON_ALL_MONITORS_ID) &&
				Main.layoutManager.monitors.length > 1 && this.get_stage())
				this._mmMirror = new SwitcherMirror(this);
			return shown;
		};
	});

	// GNOME sizes and centres the list, its icons and the thumbnail strip on
	// layoutManager.primaryMonitor. Point that at the active monitor for the
	// length of this synchronous call, so a smaller monitor gets a list that fits.
	for (const popupClass of [AltTab.AppSwitcherPopup, AltTab.WindowSwitcherPopup]) {
		_injectionManager.overrideMethod(popupClass.prototype, 'vfunc_allocate', original => {
			return function (box) {
				const {layoutManager} = Main;
				const primary = layoutManager.primaryMonitor;
				// Not set outside this mode; gone if that monitor was unplugged.
				layoutManager.primaryMonitor =
					layoutManager.monitors[this._mmMonitorIndex] ?? primary;
				try {
					original.call(this, box);
				} finally {
					layoutManager.primaryMonitor = primary;
				}
			};
		});
	}

	// The Alt+` thumbnail strip is created on demand, after show() has returned.
	_injectionManager.overrideMethod(AltTab.AppSwitcherPopup.prototype, '_createThumbnails', original => {
		return function (...args) {
			const result = original.apply(this, args);
			this._mmMirror?.addThumbnails(this._thumbnails);
			return result;
		};
	});

	// Clicking a mirrored item must not count as "clicked outside the popup".
	_injectionManager.overrideMethod(proto, '_isActorOutside', original => {
		return function (actor) {
			const mirror = this._mmMirror;
			if (mirror) {
				const [x, y] = global.get_pointer();
				if (mirror.containsPoint(x, y))
					return false;
			}
			return original.call(this, actor);
		};
	});
}

export function unpatchAltTab() {
	_injectionManager?.clear();
	_injectionManager = null;
	for (const mirror of [..._mirrors])
		mirror.destroy();
}
