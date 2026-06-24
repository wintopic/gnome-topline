# Topline

Topline is a compact, modular GNOME Shell extension that turns the top bar into a system status line.

It keeps essential signals like network speed, CPU, memory, disk usage, time, and quick toggles visible without opening a separate monitor window.

## Features

- Single-line GNOME top bar status display.
- Built-in modules for network speed, CPU, memory, disk, temperature, battery, volume, brightness, time, weather placeholder, Wi-Fi, Bluetooth, and night light.
- Two visual layouts: one shared top bar container or separate compact module chips.
- Automatic single-container width that follows enabled modules and icon visibility.
- Reorderable and toggleable modules from the preferences window.
- Optional external plugin loading with explicit trust and enable controls.
- Lightweight source layout with no Node.js or build framework requirement.

## Requirements

- GNOME Shell 50.
- GJS and GNOME Shell extension tooling.
- `glib-compile-schemas`.
- Optional command-line tools for some modules:
  - `pactl` for volume.
  - `brightnessctl` for brightness.
  - `nmcli` for Wi-Fi.
  - `bluetoothctl` for Bluetooth.

## Install From Source

Clone the repository and install the extension into your user extension directory:

```sh
git clone https://github.com/wintopic/gnome-topline.git
cd gnome-topline
make install
gnome-extensions enable topline@wintopic.github.com
```

After updating extension source files, reload GNOME Shell or log out and back in so the Shell process imports the new JavaScript.

## Development

Validate the GSettings schema:

```sh
make validate
```

Install the current working tree:

```sh
make install
```

Create a distributable extension zip:

```sh
make zip
```

Remove generated files:

```sh
make clean
```

## Project Layout

- `extension.js`: panel indicator, built-in modules, refresh loop, and plugin runtime.
- `prefs.js`: preferences window.
- `stylesheet.css`: GNOME Shell styles.
- `metadata.json`: GNOME Shell extension metadata.
- `schemas/`: GSettings schema.

## Plugins

Topline looks for external plugins in:

```text
~/.local/share/topline/plugins
```

Each plugin directory should include a `manifest.json` and a JavaScript module exporting `createModule(context)`. Plugins are only executed after they are both trusted and enabled in preferences.

The marketplace UI is experimental. By default it points at:

```text
https://raw.githubusercontent.com/wintopic/topline-market/main/marketplace.json
```

You can replace this URL in preferences.

## License

Topline is released under the MIT License.
