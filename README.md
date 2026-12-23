# Multi Monitor Bar for GNOME Shell

<p align="center">
  <strong>Add full panels, overview, and mirrored indicators to every monitor.</strong>
</p>

<p align="center">
  <a href="https://extensions.gnome.org/extension/8773/multi-monitor-bar/">GNOME Extensions</a> ·
  <a href="https://github.com/FrederykAbryan/multi-monitors-bar_fapv2">GitHub</a> ·
  <a href="#donations">Donate</a>
</p>

---

An updated fork of [spin83/multi-monitors-add-on](https://github.com/spin83/multi-monitors-add-on) with GNOME Shell support (45–51), mirrored indicators, screenshot tool cloning, Blur my Shell integration, and more.

## ✨ Features

| Feature | Description |
|---|---|
| **Panel on every monitor** | Full top bar with left / center / right sections |
| **Activities button** | Open the overview from any monitor |
| **AppMenu** | Per-monitor focused-app menu |
| **DateTime menu** | Mirrored clock & calendar |
| **Workspace thumbnails** | Slider on the left, right, or auto |
| **Mirrored indicators** | Any status-area indicator (Vitals, GSConnect, etc.) can be transferred to secondary panels |
| **Per-monitor icon selection** | Choose panel icons independently for the main monitor and each extended monitor |
| **Per-monitor bar layout** | Set the position of each extended panel and choose a color for each monitor |
| **Indicator exclusion list** | Prevent specific indicators from being transferred (e.g. Fildem) |
| **Screenshot tools on all monitors** | Clone the screenshot toolbar to every screen, or follow the cursor |
| **Alt+Tab on all monitors** | Show the Alt+Tab app/window switcher, including the Alt+\` window thumbnails, on every monitor instead of only the primary one |
| **Blur my Shell integration** | Automatically register secondary panels for blur effects |
| **Overview on extended monitors** | Show App Grid & Search on secondary displays |
| **Dock on extended monitors** | Show the overview dock on secondary displays and optionally reveal docks by hovering at the bottom edge |
| **Force workspaces on all displays** | Override GNOME's *workspaces-only-on-primary* setting |
| **Hot corners** | Enable/disable hot corners on all monitors |
| **Window drag from panel** | Drag maximized windows off the panel on any monitor |

## 📋 Compatibility

**Declared GNOME Shell support:** 45, 46, 47, 48, 49, 50, 51

Tested on:
- Fedora 43 — GNOME 49

## 📦 Installation

### Method 1: Reinstall Script (Recommended)

The included script copies everything to the extensions directory, compiles schemas, and enables the extension in one step:

```bash
chmod +x reinstall.sh
./reinstall.sh
```

> [!NOTE]
> On **Wayland** you must log out and log back in for changes to take effect.
> On **X11** press `Alt+F2`, type `r`, and press Enter.

### Method 2: Manual Installation

1. Copy the extension folder:
   ```bash
   cp -r . ~/.local/share/gnome-shell/extensions/multi-monitors-bar@frederykabryan
   ```

2. Compile schemas:
   ```bash
   glib-compile-schemas ~/.local/share/gnome-shell/extensions/multi-monitors-bar@frederykabryan/schemas/
   ```

3. Restart GNOME Shell (see note above).

4. Enable:
   ```bash
   gnome-extensions enable multi-monitors-bar@frederykabryan
   ```

## ⚙️ Configuration

Open preferences through the **Extensions** app (click the ⚙️ icon next to *Multi Monitor Bar*) or via command line:

```bash
gnome-extensions prefs multi-monitors-bar@frederykabryan
```

### Preference Switches

Open **Panels by monitor** in the extension preferences. Each
connected display gets its own checklist: **Main monitor**, **Extended 1**,
**Extended 2**, and so on. Check or uncheck an icon to change that panel
immediately. Choices are saved across restarts, and the list updates when
monitors or extensions change. Extended panels require **Show Panel** to be
enabled. Only extensions with panel indicators appear in these lists.

Hiding an icon on the main monitor still lets you display it on extended
monitors. Per-monitor choices override the existing Activities, AppMenu, and
DateTime switches for that monitor. Enable the extension to see the connected
monitors and available panel icons in preferences.

For each extended monitor, choose a bar position (top, bottom, left, or right)
and a color. The main monitor keeps GNOME's top bar, but its color can also be
changed. Use the clear button to reset a color. Extended monitors fall back to
the shared panel color, or the theme color when no shared color is set.

| Setting | Key | Default |
|---|---|---|
| Show Panel | `show-panel` | `true` |
| Show Activities Button | `show-activities` | `true` |
| Show AppMenu Button | `show-app-menu` | `true` |
| Show DateTime Menu | `show-date-time` | `true` |
| Show AppIndicators | `show-app-indicators` | `true` |
| Date and Time Position (all monitors) | `date-time-position` | `center` |
| Thumbnails Slider Position | `thumbnails-slider-position` | `auto` |
| Enable Blur my Shell | `enable-blur-my-shell` | `true` |
| Hot Corners | `org.gnome.desktop.interface enable-hot-corners` | (system default) |
| Screenshot on All Monitors | `screenshot-on-all-monitors` | `false` |
| Alt+Tab Switcher on All Monitors | `alt-tab-on-all-monitors` | `true` |
| Alt+Tab Switcher Only on the Active Monitor (the one with the pointer; overrides the setting above) | `alt-tab-on-active-monitor` | `false` |
| Force Workspaces on All Displays | `force-workspaces-on-all-displays` | `true` |
| Overview on Extended Monitors | `show-overview-on-extended-monitors` | `true` |
| Dock on Extended Monitors | `show-dock-on-extended-monitors` | `false` |
| Reveal Dock on Bottom-edge Hover | `reveal-dock-on-hover` | `false` |

The dock appears in the overview on extended monitors when enabled. Hover reveal
also works on the main monitor; on extended monitors it requires the dock setting
above. Hot corners use GNOME's desktop-wide setting, not the extension schema.

### Advanced: gsettings CLI

```bash
SCHEMA_DIR="$HOME/.local/share/gnome-shell/extensions/multi-monitors-bar@frederykabryan/schemas"

# View / set any setting
GSETTINGS_SCHEMA_DIR="$SCHEMA_DIR" gsettings get \
  org.gnome.shell.extensions.multi-monitors-bar show-panel
GSETTINGS_SCHEMA_DIR="$SCHEMA_DIR" gsettings set \
  org.gnome.shell.extensions.multi-monitors-bar show-panel true

# Exclude indicators from transfer
GSETTINGS_SCHEMA_DIR="$SCHEMA_DIR" gsettings get \
  org.gnome.shell.extensions.multi-monitors-bar exclude-indicators
GSETTINGS_SCHEMA_DIR="$SCHEMA_DIR" gsettings set \
  org.gnome.shell.extensions.multi-monitors-bar exclude-indicators \
  "['fildem-indicator', 'another-indicator']"
```

#### Finding Indicator Names

```bash
# In Looking Glass (Alt+F2 → lg → Evaluator tab):
Object.keys(Main.panel.statusArea)
```

## 🔧 Troubleshooting

<details>
<summary><strong>Extension doesn't appear</strong></summary>

1. Verify installation path:
   ```bash
   ls ~/.local/share/gnome-shell/extensions/multi-monitors-bar@frederykabryan/
   ```
2. Check compiled schema exists:
   ```bash
   ls ~/.local/share/gnome-shell/extensions/multi-monitors-bar@frederykabryan/schemas/gschemas.compiled
   ```
3. Restart GNOME Shell.
</details>

<details>
<summary><strong>Alt+Tab switcher is shown only on the main monitor</strong></summary>

Make sure *Show Alt+Tab switcher on all monitors* is on (`alt-tab-on-all-monitors`):
```bash
gsettings --schemadir ~/.local/share/gnome-shell/extensions/multi-monitors-bar@frederykabryan/schemas get org.gnome.shell.extensions.multi-monitors-bar alt-tab-on-all-monitors
```
The copies on other monitors are live clones of the real switcher. Keyboard input is handled by the
original popup, and clicking an item on any monitor selects it, but hover highlighting only works on
the primary copy.

Extensions that replace the switcher, such as CoverflowAltTab, use their own monitor settings instead.
</details>

<details>
<summary><strong>Extension is disabled again after login (NixOS / declarative dconf)</strong></summary>

If `org/gnome/shell/enabled-extensions` is managed declaratively (e.g. Home Manager `dconf.settings`),
it is reset on every activation and `gnome-extensions enable` does not persist. Add
`multi-monitors-bar@frederykabryan` to that list in your configuration.
</details>

<details>
<summary><strong>Extension fails to enable</strong></summary>

```bash
journalctl -f -o cat /usr/bin/gnome-shell
gnome-extensions info multi-monitors-bar@frederykabryan
```
</details>

<details>
<summary><strong>Panels not showing on secondary monitors</strong></summary>

1. Ensure **Show Panel** is enabled in preferences.
2. Confirm multiple monitors are connected.
3. Toggle the extension:
   ```bash
   gnome-extensions disable multi-monitors-bar@frederykabryan
   gnome-extensions enable  multi-monitors-bar@frederykabryan
   ```
</details>

<details>
<summary><strong>Indicators not transferring</strong></summary>

1. Check the exclude list:
   ```bash
   GSETTINGS_SCHEMA_DIR="$HOME/.local/share/gnome-shell/extensions/multi-monitors-bar@frederykabryan/schemas" \
     gsettings get org.gnome.shell.extensions.multi-monitors-bar exclude-indicators
   ```
2. Refresh by toggling the extension.
</details>

## 🗑️ Uninstallation

```bash
gnome-extensions disable multi-monitors-bar@frederykabryan
rm -rf ~/.local/share/gnome-shell/extensions/multi-monitors-bar@frederykabryan
# Restart GNOME Shell
```

## 🗂️ Project Structure

```
.
├── extension.js                  # Main extension entry point
├── mmpanel.js                    # Multi-monitor panel (layout, drag, indicators)
├── mmlayout.js                   # Layout manager for multi-monitor setup
├── mmoverview.js                 # Overview / workspace views on secondary monitors
├── mmcalendar.js                 # DateTime menu for secondary monitors
├── mirroredIndicatorButton.js    # Generic indicator mirroring via Clutter.Clone
├── statusIndicatorsController.js # Manages indicator transfer lifecycle
├── screenshotPatch.js            # Screenshot UI cloning to all monitors
├── altTabPatch.js                # Alt+Tab switcher mirroring to all monitors
├── mmPanelConstants.js           # Shared constants and settings keys
├── common.js                     # Shell version detection & utility helpers
├── utils.js                      # Misc utilities
├── prefs.js                      # Preferences dialog (Adw / GTK4)
├── metadata.json                 # Extension metadata & version
├── stylesheet.css                # Panel & indicator CSS
├── schemas/                      # GSettings schema definitions
│   └── org.gnome.shell.extensions.multi-monitors-bar.gschema.xml
└── reinstall.sh                  # One-step reinstall script
```

## 🛠️ Development

Build the upload archive with `bash package.sh`. It includes runtime JavaScript,
metadata, styles, the license, and schema XML. Compiled schemas are excluded;
GNOME Shell 45+ compiles them during installation.

After modifying the source:

1. Run the reinstall script (or copy files manually):
   ```bash
   ./reinstall.sh
   ```
2. On Wayland, log out / log back in. On X11, press `Alt+F2` → `r`.
3. Watch logs for errors:
   ```bash
   journalctl -f -o cat /usr/bin/gnome-shell
   ```

## ❤️ Donations & Sponsors

If you find this extension useful, please consider supporting development.

### Top Donators
| Donator | Type | Link |
| :--- | :--- | :--- |
| <img src="https://github.com/MrNerdy42.png" width="32"> **MrNerdy42** | Individual | [GitHub Profile](https://github.com/MrNerdy42) |
| <img src="https://github.com/brianpeiris.png" width="32"> **brianpeiris** | Individual | [GitHub Profile](https://github.com/brianpeiris) |
| <img src="https://github.com/MaggiWuerze.png" width="32"> **MaggiWuerze** | Individual | [GitHub Profile](https://github.com/MaggiWuerze) |

### Support the Project
- **Ko-fi:** [frederykabryan](https://ko-fi.com/frederykabryan)
- **PayPal:** [multimonitorbar](https://paypal.me/multimonitorbar)

## 📄 License

This program is free software; you can redistribute it and/or modify it under the terms of the [GNU General Public License v2](https://www.gnu.org/licenses/old-licenses/gpl-2.0.html) (or any later version).

## 🙏 Credits

- **Original author:** [spin83](https://github.com/spin83/multi-monitors-add-on)
- **Forked & MOdify by:** Frederyk Abryan Palinoan — with extensive help from Claude, Gemini, ChatGPT and GitHub Copilot
