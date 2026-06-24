import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const UUID = 'topline@wintopic.github.com';
const PLUGIN_DIR = GLib.build_filenamev([GLib.get_user_data_dir(), 'topline', 'plugins']);
const DEFAULT_MODULE_WIDTH = 62;
const MODULE_ICON_SLOT_WIDTH = 18;
const SINGLE_MODULE_SPACING = 5;
const EMPTY_PANEL_WIDTH = 104;
const DEFAULT_ORDER = [
    'network',
    'cpu',
    'memory',
    'disk',
    'temperature',
    'battery',
    'volume',
    'brightness',
    'time',
    'weather',
    'wifi',
    'bluetooth',
    'night-light',
];

function readTextFile(path) {
    try {
        const [ok, contents] = GLib.file_get_contents(path);
        if (!ok)
            return null;
        return new TextDecoder().decode(contents);
    } catch (e) {
        return null;
    }
}

function listDir(path) {
    try {
        const dir = Gio.File.new_for_path(path);
        const enumerator = dir.enumerate_children(
            'standard::name,standard::type',
            Gio.FileQueryInfoFlags.NONE,
            null);
        const names = [];
        let info;
        while ((info = enumerator.next_file(null)) !== null)
            names.push(info.get_name());
        enumerator.close(null);
        return names;
    } catch (e) {
        return [];
    }
}

function runCommand(argv) {
    try {
        const [ok, stdout, stderr, status] = GLib.spawn_sync(
            null,
            argv,
            null,
            GLib.SpawnFlags.SEARCH_PATH,
            null);
        if (!ok || status !== 0)
            return null;
        return new TextDecoder().decode(stdout).trim();
    } catch (e) {
        return null;
    }
}

function commandExists(command) {
    return runCommand(['sh', '-c', `command -v ${command}`]) !== null;
}

function clampNumber(value, min, max, fallback) {
    if (!Number.isFinite(value))
        return fallback;
    return Math.max(min, Math.min(max, value));
}

function clampIntSetting(settings, key, min, max, fallback) {
    try {
        return clampNumber(settings.get_int(key), min, max, fallback);
    } catch (e) {
        return fallback;
    }
}

function getBooleanSetting(settings, key, fallback) {
    try {
        return settings.get_boolean(key);
    } catch (e) {
        return fallback;
    }
}

function moduleBaseWidth(descriptor) {
    const width = Number(descriptor.width);
    if (!Number.isFinite(width) || width <= 0)
        return DEFAULT_MODULE_WIDTH;
    return Math.round(width);
}

function moduleValueWidth(descriptor) {
    return Math.max(26, moduleBaseWidth(descriptor) - MODULE_ICON_SLOT_WIDTH);
}

function moduleDisplayWidth(descriptor, showIcons) {
    return showIcons ? moduleBaseWidth(descriptor) : moduleValueWidth(descriptor);
}

function singlePanelWidth(descriptors, settings) {
    if (descriptors.length === 0)
        return EMPTY_PANEL_WIDTH;

    const showIcons = settings.get_boolean('show-icons');
    const modulesWidth = descriptors.reduce(
        (sum, descriptor) => sum + moduleDisplayWidth(descriptor, showIcons),
        0);
    const spacingWidth = Math.max(0, descriptors.length - 1) * SINGLE_MODULE_SPACING;
    return modulesWidth + spacingWidth;
}

function formatNumber(value) {
    if (value >= 100)
        return `${Math.round(value)}`;
    return value.toFixed(1);
}

function formatRate(bytesPerSecond) {
    if (!Number.isFinite(bytesPerSecond) || bytesPerSecond < 0)
        bytesPerSecond = 0;

    if (bytesPerSecond < 1000)
        return {number: `${Math.round(bytesPerSecond)}`, unit: 'B/s'};
    if (bytesPerSecond < 1000 * 1000)
        return {number: formatNumber(bytesPerSecond / 1000), unit: 'K/s'};
    if (bytesPerSecond < 1000 * 1000 * 1000)
        return {number: formatNumber(bytesPerSecond / 1000000), unit: 'M/s'};
    return {number: formatNumber(bytesPerSecond / 1000000000), unit: 'G/s'};
}

function rateText(parts) {
    return `${parts.number}${parts.unit}`;
}

function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0)
        bytes = 0;

    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let value = bytes;
    let unitIndex = 0;
    while (value >= 1000 && unitIndex < units.length - 1) {
        value /= 1000;
        unitIndex++;
    }

    if (unitIndex === 0)
        return `${Math.round(value)}${units[unitIndex]}`;
    if (value >= 100)
        return `${Math.round(value)}${units[unitIndex]}`;
    return `${value.toFixed(1)}${units[unitIndex]}`;
}

function readNetworkTotals() {
    const text = readTextFile('/proc/net/dev');
    if (!text)
        return null;

    let rxBytes = 0;
    let txBytes = 0;
    const ifaceNames = [];
    for (const line of text.split('\n').slice(2)) {
        const trimmed = line.trim();
        if (!trimmed)
            continue;

        const [ifaceRaw, stats] = trimmed.split(':');
        const iface = ifaceRaw?.trim();
        if (!iface || iface === 'lo' || !stats)
            continue;

        const fields = stats.trim().split(/\s+/);
        if (fields.length < 16)
            continue;

        rxBytes += Number(fields[0]) || 0;
        txBytes += Number(fields[8]) || 0;
        ifaceNames.push(iface);
    }

    return {
        rxBytes,
        txBytes,
        ifaceNames,
        timestamp: GLib.get_monotonic_time() / 1000000,
    };
}

function readCpuTotals() {
    const text = readTextFile('/proc/stat');
    const line = text?.split('\n')[0] ?? '';
    if (!line.startsWith('cpu '))
        return null;

    const fields = line.trim().split(/\s+/).slice(1).map(value => Number(value) || 0);
    const idle = (fields[3] || 0) + (fields[4] || 0);
    const total = fields.reduce((sum, value) => sum + value, 0);
    return {idle, total};
}

function readMemoryInfo() {
    const text = readTextFile('/proc/meminfo');
    if (!text)
        return null;

    const values = {};
    for (const line of text.split('\n')) {
        const match = line.match(/^([^:]+):\s+(\d+)/);
        if (match)
            values[match[1]] = Number(match[2]) * 1024;
    }

    if (!values.MemTotal || !values.MemAvailable)
        return null;

    const used = values.MemTotal - values.MemAvailable;
    return {
        total: values.MemTotal,
        used,
        percent: used / values.MemTotal * 100,
    };
}

function readDiskInfo(path = '/') {
    try {
        const file = Gio.File.new_for_path(path);
        const info = file.query_filesystem_info('filesystem::*', null);
        const size = info.get_attribute_uint64('filesystem::size');
        const free = info.get_attribute_uint64('filesystem::free');
        const used = Math.max(0, size - free);
        return {
            size,
            free,
            used,
            percent: size > 0 ? used / size * 100 : 0,
        };
    } catch (e) {
        return null;
    }
}

function readTemperature() {
    for (const hwmon of listDir('/sys/class/hwmon')) {
        const dir = `/sys/class/hwmon/${hwmon}`;
        for (const name of listDir(dir)) {
            if (!/^temp\d+_input$/.test(name))
                continue;

            const raw = Number(readTextFile(`${dir}/${name}`));
            if (!Number.isFinite(raw) || raw <= 0)
                continue;
            return raw / 1000;
        }
    }

    for (const thermal of listDir('/sys/class/thermal')) {
        const path = `/sys/class/thermal/${thermal}/temp`;
        const raw = Number(readTextFile(path));
        if (Number.isFinite(raw) && raw > 0)
            return raw / 1000;
    }

    return null;
}

function readBattery() {
    for (const supply of listDir('/sys/class/power_supply')) {
        const dir = `/sys/class/power_supply/${supply}`;
        if ((readTextFile(`${dir}/type`) ?? '').trim() !== 'Battery')
            continue;

        const capacity = Number(readTextFile(`${dir}/capacity`));
        const status = (readTextFile(`${dir}/status`) ?? '').trim();
        if (Number.isFinite(capacity))
            return {capacity, status};
    }
    return null;
}

function readVolume(state) {
    if (state.pactlAvailable === undefined)
        state.pactlAvailable = commandExists('pactl');
    if (!state.pactlAvailable)
        return null;

    const output = runCommand(['pactl', 'get-sink-volume', '@DEFAULT_SINK@']);
    const match = output?.match(/(\d+)%/);
    if (!match)
        return null;
    return Number(match[1]);
}

function readBrightness(state) {
    if (state.brightnessctlAvailable === undefined)
        state.brightnessctlAvailable = commandExists('brightnessctl');
    if (!state.brightnessctlAvailable)
        return null;

    const output = runCommand(['brightnessctl', 'info']);
    const match = output?.match(/\((\d+)%\)/);
    if (!match)
        return null;
    return Number(match[1]);
}

function readWifiState() {
    const output = runCommand(['nmcli', 'radio', 'wifi']);
    if (output === 'enabled')
        return true;
    if (output === 'disabled')
        return false;
    return null;
}

function readBluetoothState() {
    const output = runCommand(['bluetoothctl', 'show']);
    if (!output)
        return null;
    const match = output.match(/Powered:\s+(yes|no)/);
    if (!match)
        return null;
    return match[1] === 'yes';
}

function getNightLightSettings(state) {
    if (state.nightLightSettings !== undefined)
        return state.nightLightSettings;
    try {
        state.nightLightSettings = new Gio.Settings({
            schema_id: 'org.gnome.settings-daemon.plugins.color',
        });
    } catch (e) {
        state.nightLightSettings = null;
    }
    return state.nightLightSettings;
}

const BUILT_IN_MODULES = [
    {
        id: 'network',
        label: '网速',
        iconName: 'network-idle-symbolic',
        width: 92,
        kind: 'network',
        update(state) {
            const current = readNetworkTotals();
            if (!current || !state.previous) {
                state.previous = current;
                const zero = formatRate(0);
                return {
                    up: zero,
                    down: zero,
                    short: `↑${rateText(zero)}`,
                    detail: '上传 0B/s  下载 0B/s',
                    meta: '接口 0',
                };
            }

            const elapsed = Math.max(current.timestamp - state.previous.timestamp, 1);
            const down = formatRate((current.rxBytes - state.previous.rxBytes) / elapsed);
            const up = formatRate((current.txBytes - state.previous.txBytes) / elapsed);
            state.previous = current;
            return {
                up,
                down,
                short: `↑${rateText(up)}`,
                detail: `上传 ${rateText(up)}  下载 ${rateText(down)}`,
                meta: `累计 ↑ ${formatBytes(current.txBytes)}  ↓ ${formatBytes(current.rxBytes)}  接口 ${current.ifaceNames.length}`,
            };
        },
    },
    {
        id: 'cpu',
        label: 'CPU',
        iconName: 'cpu-symbolic',
        fallbackIconName: 'utilities-system-monitor-symbolic',
        width: 56,
        update(state) {
            const current = readCpuTotals();
            if (!current || !state.previous) {
                state.previous = current;
                return {short: 'CPU 0%', detail: 'CPU 使用率 0%'};
            }

            const idleDelta = current.idle - state.previous.idle;
            const totalDelta = current.total - state.previous.total;
            state.previous = current;
            const percent = totalDelta > 0 ? (1 - idleDelta / totalDelta) * 100 : 0;
            const rounded = Math.max(0, Math.min(100, Math.round(percent)));
            return {short: `${rounded}%`, detail: `CPU 使用率 ${rounded}%`};
        },
    },
    {
        id: 'memory',
        label: '内存',
        iconName: 'media-flash-symbolic',
        fallbackIconName: 'drive-harddisk-symbolic',
        width: 62,
        update() {
            const info = readMemoryInfo();
            if (!info)
                return {short: 'N/A', detail: '内存信息不可用', unavailable: true};
            const percent = Math.round(info.percent);
            return {
                short: `${percent}%`,
                detail: `内存 ${percent}%  ${formatBytes(info.used)} / ${formatBytes(info.total)}`,
            };
        },
    },
    {
        id: 'disk',
        label: '磁盘',
        iconName: 'drive-harddisk-symbolic',
        width: 62,
        update(state, tick) {
            if (!state.cached || tick % 5 === 0)
                state.cached = readDiskInfo('/');
            const info = state.cached;
            if (!info)
                return {short: 'N/A', detail: '磁盘信息不可用', unavailable: true};
            const percent = Math.round(info.percent);
            return {
                short: `${percent}%`,
                detail: `磁盘 ${percent}%  ${formatBytes(info.used)} / ${formatBytes(info.size)}`,
            };
        },
    },
    {
        id: 'temperature',
        label: '温度',
        iconName: 'temperature-symbolic',
        fallbackIconName: 'dialog-information-symbolic',
        width: 58,
        update(state, tick) {
            if (state.cached === undefined || tick % 5 === 0)
                state.cached = readTemperature();
            if (state.cached === null)
                return {short: 'N/A', detail: '未检测到温度传感器', unavailable: true};
            const value = Math.round(state.cached);
            return {short: `${value}C`, detail: `温度 ${value}C`};
        },
    },
    {
        id: 'battery',
        label: '电池',
        iconName: 'battery-good-symbolic',
        fallbackIconName: 'battery-symbolic',
        width: 58,
        update(state, tick) {
            if (state.cached === undefined || tick % 10 === 0)
                state.cached = readBattery();
            if (!state.cached)
                return {short: 'N/A', detail: '未检测到电池', unavailable: true};
            return {
                short: `${Math.round(state.cached.capacity)}%`,
                detail: `电池 ${Math.round(state.cached.capacity)}%  ${state.cached.status}`,
            };
        },
    },
    {
        id: 'volume',
        label: '音量',
        iconName: 'audio-volume-medium-symbolic',
        width: 58,
        update(state, tick) {
            if (state.cached === undefined || tick % 3 === 0)
                state.cached = readVolume(state);
            if (state.cached === null)
                return {short: 'N/A', detail: '音量控制不可用: 未找到 pactl', unavailable: true};
            return {short: `${state.cached}%`, detail: `音量 ${state.cached}%`};
        },
    },
    {
        id: 'brightness',
        label: '亮度',
        iconName: 'display-brightness-symbolic',
        fallbackIconName: 'video-display-symbolic',
        width: 58,
        update(state, tick) {
            if (state.cached === undefined || tick % 3 === 0)
                state.cached = readBrightness(state);
            if (state.cached === null)
                return {short: 'N/A', detail: '亮度控制不可用: 未找到 brightnessctl', unavailable: true};
            return {short: `${state.cached}%`, detail: `亮度 ${state.cached}%`};
        },
    },
    {
        id: 'time',
        label: '时间',
        iconName: 'alarm-symbolic',
        width: 62,
        update() {
            const now = GLib.DateTime.new_now_local();
            return {
                short: now.format('%H:%M'),
                detail: now.format('时间 %Y-%m-%d %H:%M:%S'),
            };
        },
    },
    {
        id: 'weather',
        label: '天气',
        iconName: 'weather-clear-symbolic',
        width: 64,
        update() {
            return {
                short: '占位',
                detail: '天气模块已预留，第一版不联网获取天气',
                unavailable: true,
            };
        },
    },
    {
        id: 'wifi',
        label: 'Wi-Fi',
        iconName: 'network-wireless-signal-excellent-symbolic',
        fallbackIconName: 'network-wireless-symbolic',
        width: 62,
        toggle() {
            const enabled = readWifiState();
            if (enabled === null)
                return;
            runCommand(['nmcli', 'radio', 'wifi', enabled ? 'off' : 'on']);
        },
        update(state, tick) {
            if (state.cached === undefined || tick % 5 === 0)
                state.cached = readWifiState();
            if (state.cached === null)
                return {short: 'N/A', detail: 'Wi-Fi 状态不可用', unavailable: true};
            return {
                short: state.cached ? '开' : '关',
                detail: `Wi-Fi ${state.cached ? '已开启' : '已关闭'}`,
            };
        },
    },
    {
        id: 'bluetooth',
        label: '蓝牙',
        iconName: 'bluetooth-active-symbolic',
        fallbackIconName: 'bluetooth-symbolic',
        width: 62,
        toggle() {
            const enabled = readBluetoothState();
            if (enabled === null)
                return;
            runCommand(['bluetoothctl', 'power', enabled ? 'off' : 'on']);
        },
        update(state, tick) {
            if (state.cached === undefined || tick % 5 === 0)
                state.cached = readBluetoothState();
            if (state.cached === null)
                return {short: 'N/A', detail: '蓝牙状态不可用', unavailable: true};
            return {
                short: state.cached ? '开' : '关',
                detail: `蓝牙 ${state.cached ? '已开启' : '已关闭'}`,
            };
        },
    },
    {
        id: 'night-light',
        label: '夜间',
        iconName: 'night-light-symbolic',
        fallbackIconName: 'weather-clear-night-symbolic',
        width: 62,
        toggle(state) {
            const settings = getNightLightSettings(state);
            if (!settings)
                return;
            settings.set_boolean('night-light-enabled', !settings.get_boolean('night-light-enabled'));
        },
        update(state) {
            const settings = getNightLightSettings(state);
            if (!settings)
                return {short: 'N/A', detail: '夜间模式设置不可用', unavailable: true};
            const enabled = settings.get_boolean('night-light-enabled');
            return {
                short: enabled ? '开' : '关',
                detail: `夜间模式 ${enabled ? '已开启' : '已关闭'}`,
            };
        },
    },
];

const MODULE_BY_ID = new Map(BUILT_IN_MODULES.map(module => [module.id, module]));

const ModuleView = GObject.registerClass(
class ModuleView extends St.BoxLayout {
    _init(descriptor, settings) {
        super._init({
            style_class: 'topline-module',
            vertical: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._descriptor = descriptor;
        this._settings = settings;
        this._state = {};
        this._lastResult = null;

        this.set_height(28);

        if (descriptor.kind === 'network')
            this._buildNetwork();
        else
            this._buildGeneric();

        this.syncSettings();
    }

    get descriptor() {
        return this._descriptor;
    }

    get lastResult() {
        return this._lastResult;
    }

    _buildIcon() {
        this._icon = new St.Icon({
            icon_name: this._descriptor.iconName ?? this._descriptor.fallbackIconName ?? 'application-x-addon-symbolic',
            style_class: 'topline-icon',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.add_child(this._icon);
    }

    _buildGeneric() {
        this._buildIcon();
        this._label = new St.Label({
            style_class: 'topline-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._label.clutter_text.set({
            ellipsize: Pango.EllipsizeMode.NONE,
            line_wrap: false,
            single_line_mode: true,
            x_align: Clutter.ActorAlign.END,
        });
        this.add_child(this._label);
    }

    _buildNetwork() {
        this._buildIcon();
        this._networkBox = new St.BoxLayout({
            style_class: 'topline-network',
            vertical: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._up = this._createNetworkRow('▲');
        this._down = this._createNetworkRow('▼');
        this._networkBox.add_child(this._up.row);
        this._networkBox.add_child(this._down.row);
        this.add_child(this._networkBox);
    }

    _createNetworkRow(arrow) {
        const row = new St.BoxLayout({
            style_class: 'topline-network-row',
            vertical: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        row.set_height(14);

        const arrowLabel = new St.Label({
            text: arrow,
            style_class: 'topline-network-arrow',
            y_align: Clutter.ActorAlign.CENTER,
        });
        arrowLabel.clutter_text.set({single_line_mode: true});
        row.add_child(arrowLabel);

        const number = new St.Label({
            style_class: 'topline-label topline-network-number',
            y_align: Clutter.ActorAlign.CENTER,
        });
        number.clutter_text.set({
            ellipsize: Pango.EllipsizeMode.NONE,
            line_wrap: false,
            single_line_mode: true,
            x_align: Clutter.ActorAlign.END,
        });
        row.add_child(number);

        const unit = new St.Label({
            style_class: 'topline-label topline-network-unit',
            y_align: Clutter.ActorAlign.CENTER,
        });
        unit.clutter_text.set({
            ellipsize: Pango.EllipsizeMode.NONE,
            line_wrap: false,
            single_line_mode: true,
            x_align: Clutter.ActorAlign.START,
        });
        row.add_child(unit);

        return {row, number, unit};
    }

    syncSettings() {
        const showIcons = this._settings.get_boolean('show-icons');
        const weight = clampIntSetting(this._settings, 'font-weight', 300, 900, 650);
        const valueWidth = moduleValueWidth(this._descriptor);
        this.set_width(moduleDisplayWidth(this._descriptor, showIcons));
        if (this._label)
            this._label.set_width(valueWidth);
        if (this._networkBox)
            this._networkBox.set_width(valueWidth);

        if (this._icon)
            this._icon.visible = showIcons;

        for (const label of [this._label, this._up?.number, this._up?.unit, this._down?.number, this._down?.unit, this._up?.row, this._down?.row]) {
            if (label?.set_style)
                label.set_style(`font-weight: ${weight};`);
        }
    }

    update(tick) {
        try {
            this._lastResult = this._descriptor.update?.(this._state, tick) ?? {
                short: 'N/A',
                detail: `${this._descriptor.label} 没有更新器`,
                unavailable: true,
            };
        } catch (e) {
            this._lastResult = {
                short: 'ERR',
                detail: `${this._descriptor.label} 更新失败: ${e.message}`,
                unavailable: true,
            };
        }

        if (this._descriptor.kind === 'network') {
            const up = this._lastResult.up ?? formatRate(0);
            const down = this._lastResult.down ?? formatRate(0);
            this._up.number.text = up.number;
            this._up.unit.text = up.unit;
            this._down.number.text = down.number;
            this._down.unit.text = down.unit;
        } else if (this._label) {
            this._label.text = this._lastResult.short ?? 'N/A';
        }
    }

    trigger() {
        try {
            this._descriptor.toggle?.(this._state);
        } catch (e) {
            console.warn(`Topline toggle failed for ${this._descriptor.id}: ${e.message}`);
        }
    }

    destroy() {
        try {
            this._descriptor.destroy?.(this._state);
        } catch (e) {
            console.warn(`Topline destroy failed for ${this._descriptor.id}: ${e.message}`);
        }
        super.destroy();
    }
});

const TopbarSuiteIndicator = GObject.registerClass(
class TopbarSuiteIndicator extends PanelMenu.Button {
    _init(extension, settings) {
        super._init(0.0, 'Topline');

        this._extension = extension;
        this._settings = settings;
        this._tick = 0;
        this._views = [];
        this._detailItems = new Map();
        this._externalDescriptors = [];
        this._settingSignals = [];
        this._pluginLoadSerial = 0;
        this._destroyed = false;

        this.add_style_class_name('topline-button');
        this._connectSettings();
        this._buildPanel();
        this._buildMenu();
        this._loadExternalPlugins();
        this._refresh();
        this._ensureTimeout();

        this.connect('destroy', () => this._cleanup());
    }

    _connectSettings() {
        for (const key of [
            'layout-mode',
            'auto-panel-width',
            'panel-width',
            'refresh-interval',
            'show-icons',
            'font-weight',
            'enabled-modules',
            'module-order',
            'enabled-plugins',
            'trusted-plugins',
        ]) {
            const signal = this._settings.connect(`changed::${key}`, () => {
                if (this._destroyed)
                    return;

                if (key === 'enabled-plugins' || key === 'trusted-plugins') {
                    this._clearTimeout();
                    this._loadExternalPlugins();
                    this._ensureTimeout();
                    return;
                }

                this._clearTimeout();
                this._buildPanel();
                this._buildMenu();
                this._refresh();
                this._ensureTimeout();
            });
            this._settingSignals.push(signal);
        }
    }

    _cleanup() {
        if (this._destroyed)
            return;

        this._destroyed = true;
        this._clearTimeout();
        for (const signal of this._settingSignals)
            this._settings.disconnect(signal);
        this._settingSignals = [];
        this._views = [];
        this._box = null;
    }

    shutdown() {
        this._cleanup();
        this.destroy();
    }

    _getOrderedBuiltIns() {
        const enabled = new Set(this._settings.get_strv('enabled-modules'));
        const order = this._settings.get_strv('module-order');
        const normalized = [];
        for (const id of [...order, ...DEFAULT_ORDER]) {
            if (!MODULE_BY_ID.has(id) || normalized.includes(id))
                continue;
            normalized.push(id);
        }
        return normalized
            .filter(id => enabled.has(id))
            .map(id => MODULE_BY_ID.get(id));
    }

    _getActiveDescriptors() {
        return [
            ...this._getOrderedBuiltIns(),
            ...this._externalDescriptors,
        ];
    }

    _buildPanel() {
        if (this._destroyed)
            return;

        if (this._box) {
            const oldBox = this._box;
            this._box = null;
            this._views = [];
            this.remove_child(oldBox);
            oldBox.destroy();
        } else {
            this._views = [];
        }

        const descriptors = this._getActiveDescriptors();
        const mode = this._settings.get_string('layout-mode') === 'multi' ? 'multi' : 'single';
        this._box = new St.BoxLayout({
            style_class: `topline-box topline-${mode}`,
            vertical: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._box.set_height(32);
        if (mode === 'single') {
            const autoWidth = getBooleanSetting(this._settings, 'auto-panel-width', true);
            const width = autoWidth
                ? singlePanelWidth(descriptors, this._settings)
                : clampIntSetting(this._settings, 'panel-width', 160, 900, 420);
            this._box.set_width(width);
        }

        for (const descriptor of descriptors) {
            const view = new ModuleView(descriptor, this._settings);
            this._views.push(view);
            this._box.add_child(view);
        }

        if (this._views.length === 0) {
            const empty = new St.Label({
                text: 'Topline',
                style_class: 'topline-label',
                y_align: Clutter.ActorAlign.CENTER,
            });
            empty.clutter_text.set({single_line_mode: true});
            this._box.add_child(empty);
        }

        this.add_child(this._box);
    }

    _buildMenu() {
        if (this._destroyed)
            return;

        this.menu.removeAll();
        this._detailItems.clear();

        const title = new PopupMenu.PopupMenuItem('Topline', {
            reactive: false,
            can_focus: false,
        });
        title.add_style_class_name('topline-menu-title');
        title.setSensitive(false);
        this.menu.addMenuItem(title);

        for (const descriptor of this._getActiveDescriptors()) {
            const item = new PopupMenu.PopupMenuItem(`${descriptor.label}: --`, {
                reactive: false,
                can_focus: false,
            });
            item.setSensitive(false);
            this.menu.addMenuItem(item);
            this._detailItems.set(descriptor.id, item);
        }

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        for (const descriptor of this._getActiveDescriptors().filter(module => module.toggle)) {
            const item = new PopupMenu.PopupMenuItem(`切换 ${descriptor.label}`);
            item.connect('activate', () => {
                const view = this._views.find(candidate => candidate.descriptor.id === descriptor.id);
                view?.trigger();
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
                    this._refresh();
                    return GLib.SOURCE_REMOVE;
                });
            });
            this.menu.addMenuItem(item);
        }

        if (this._getActiveDescriptors().some(module => module.toggle))
            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const prefsItem = new PopupMenu.PopupMenuItem('设置...');
        prefsItem.connect('activate', () => this._extension.openPreferences());
        this.menu.addMenuItem(prefsItem);
    }

    _refresh() {
        if (this._destroyed)
            return;

        this._tick++;
        for (const view of this._views) {
            view.syncSettings();
            view.update(this._tick);
            const result = view.lastResult;
            const item = this._detailItems.get(view.descriptor.id);
            if (item && result) {
                const meta = result.meta ? `  ${result.meta}` : '';
                item.label.text = `${view.descriptor.label}: ${result.detail ?? result.short ?? '--'}${meta}`;
            }
        }

        const accessible = this._views
            .map(view => `${view.descriptor.label} ${view.lastResult?.short ?? ''}`)
            .join(', ');
        this.set_accessible_name(accessible || 'Topline');
    }

    _ensureTimeout() {
        if (this._destroyed)
            return;

        if (this._updateId)
            return;

        const interval = clampIntSetting(this._settings, 'refresh-interval', 1, 60, 1);
        this._updateId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            interval,
            () => {
                this._refresh();
                return GLib.SOURCE_CONTINUE;
            });
    }

    _clearTimeout() {
        if (!this._updateId)
            return;
        GLib.source_remove(this._updateId);
        this._updateId = 0;
    }

    _resetTimeout() {
        this._clearTimeout();
        this._ensureTimeout();
    }

    async _loadExternalPlugins() {
        if (this._destroyed)
            return;

        const serial = ++this._pluginLoadSerial;
        const trusted = new Set(this._settings.get_strv('trusted-plugins'));
        const enabled = new Set(this._settings.get_strv('enabled-plugins'));
        const descriptors = [];

        try {
            GLib.mkdir_with_parents(PLUGIN_DIR, 0o755);
        } catch (e) {
            console.warn(`Topline could not create plugin dir: ${e.message}`);
        }

        for (const dirName of listDir(PLUGIN_DIR)) {
            if (!trusted.has(dirName) || !enabled.has(dirName))
                continue;

            const pluginPath = GLib.build_filenamev([PLUGIN_DIR, dirName]);
            const manifestText = readTextFile(GLib.build_filenamev([pluginPath, 'manifest.json']));
            if (!manifestText)
                continue;

            let manifest;
            try {
                manifest = JSON.parse(manifestText);
            } catch (e) {
                console.warn(`Topline plugin manifest parse failed for ${dirName}: ${e.message}`);
                continue;
            }

            try {
                const modulePath = GLib.build_filenamev([pluginPath, manifest.main ?? 'module.js']);
                const module = await import(GLib.filename_to_uri(modulePath, null));
                if (this._destroyed || serial !== this._pluginLoadSerial)
                    return;

                const instance = module.createModule?.({
                    St,
                    Gio,
                    GLib,
                    Clutter,
                    settings: this._settings,
                    pluginPath,
                });
                if (!instance)
                    continue;

                descriptors.push({
                    id: `plugin:${manifest.id ?? dirName}`,
                    label: manifest.name ?? dirName,
                    iconName: manifest.iconName ?? 'application-x-addon-symbolic',
                    width: manifest.width ?? 70,
                    update: state => {
                        if (instance.update)
                            return instance.update(state);
                        if (instance.getText)
                            return {short: instance.getText(), detail: instance.getText()};
                        return {short: '--', detail: `${manifest.name ?? dirName} 已加载`};
                    },
                    toggle: instance.toggle ? state => instance.toggle(state) : null,
                    destroy: state => instance.destroy?.(state),
                });
            } catch (e) {
                console.warn(`Topline plugin load failed for ${dirName}: ${e.message}`);
            }
        }

        if (this._destroyed || serial !== this._pluginLoadSerial)
            return;

        this._externalDescriptors = descriptors;
        this._buildPanel();
        this._buildMenu();
        this._refresh();
    }
});

export default class TopbarSuiteExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._indicator = new TopbarSuiteIndicator(this, this._settings);
        Main.panel.addToStatusArea(UUID, this._indicator, 1, 'right');
    }

    disable() {
        this._indicator?.shutdown();
        this._indicator = null;
        this._settings = null;
    }
}
