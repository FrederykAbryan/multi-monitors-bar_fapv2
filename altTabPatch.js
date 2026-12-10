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

import Clutter from 'gi://Clutter';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as AltTab from 'resource:///org/gnome/shell/ui/altTab.js';
import * as SwitcherPopup from 'resource:///org/gnome/shell/ui/switcherPopup.js';
import { InjectionManager } from 'resource:///org/gnome/shell/extensions/extension.js';

export const ALT_TAB_ON_ALL_MONITORS_ID = 'alt-tab-on-all-monitors';

let _injectionManager = null;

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
		// Maps each strip actor to { clones, ids }.
		this._thumbs = new Map();
		this._listIds = [];
		this._popupIds = [];

		this._listIds.push(this._list.connect('notify::allocation', () => this._layout()));
		this._popupIds.push(popup.connect('notify::opacity', () => this._syncOpacity()));
		this._popupIds.push(popup.connect('button-press-event',
			(_actor, event) => this._onButtonPress(event)));
		this._monitorsId = Main.layoutManager.connect('monitors-changed', () => this._rebuild());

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
		for (const [actor, entry] of this._thumbs)
			entry.clones = monitors.map(monitor => this._makeClone(actor, monitor));
		this._layout();
	}

	_allClones() {
		const thumbClones = [...this._thumbs.values()].flatMap(entry => entry.clones);
		return [...this._clones, ...thumbClones];
	}

	addThumbnails(actor) {
		if (!this._popup || !actor || this._thumbs.has(actor))
			return;
		const entry = {
			clones: this._secondaryMonitors().map(monitor => this._makeClone(actor, monitor)),
			ids: [],
		};
		entry.ids.push(actor.connect('notify::allocation', () => this._layout()));
		entry.ids.push(actor.connect('destroy', () => this._removeThumbnails(actor, false)));
		this._thumbs.set(actor, entry);
		this._layout();
	}

	_removeThumbnails(actor, disconnect) {
		const entry = this._thumbs.get(actor);
		if (!entry)
			return;
		this._thumbs.delete(actor);
		if (disconnect) {
			for (const id of entry.ids)
				actor.disconnect(id);
		}
		for (const clone of entry.clones)
			clone.destroy();
	}

	_syncOpacity() {
		for (const clone of this._allClones())
			clone.opacity = this._popup.opacity;
	}

	// Scale is uniform and only ever shrinks, so a list sized for a large
	// primary monitor still fits on a smaller secondary one.
	_layout() {
		if (!this._popup)
			return;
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
		for (const [actor, entry] of this._thumbs) {
			const [width_, height_] = actor.get_size();
			if (width_ <= 0 || height_ <= 0)
				continue;
			const [actorX, actorY] = actor.get_transformed_position();
			for (const clone of entry.clones) {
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
		if (!this._popup)
			return;
		if (this._monitorsId) {
			Main.layoutManager.disconnect(this._monitorsId);
			this._monitorsId = 0;
		}
		for (const id of this._listIds)
			this._list.disconnect(id);
		for (const id of this._popupIds)
			this._popup.disconnect(id);
		this._listIds = [];
		this._popupIds = [];
		for (const actor of [...this._thumbs.keys()])
			this._removeThumbnails(actor, true);
		for (const clone of this._clones)
			clone.destroy();
		this._clones = [];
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
			const shown = original.apply(this, args);
			// show() can finish and destroy the popup straight away when Alt was
			// already released, so only mirror a popup that is still alive.
			if (shown && !this._mmMirror && _isMirrored(this) && this._switcherList &&
				settings.get_boolean(ALT_TAB_ON_ALL_MONITORS_ID) &&
				Main.layoutManager.monitors.length > 1 && this.get_stage()) {
				this._mmMirror = new SwitcherMirror(this);
				this.connect('destroy', () => {
					this._mmMirror?.destroy();
					this._mmMirror = null;
				});
			}
			return shown;
		};
	});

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
}
