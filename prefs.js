import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';
import Soup from 'gi://Soup';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const PLUGIN_DIR = GLib.build_filenamev([GLib.get_user_data_dir(), 'topline', 'plugins']);
const MARKET_CACHE = GLib.build_filenamev([GLib.get_user_cache_dir(), 'topline']);

const MODULES = [
    {id: 'network', label: '网速', description: '上传、下载速度和累计流量。'},
    {id: 'cpu', label: 'CPU', description: '处理器使用率。'},
    {id: 'memory', label: '内存', description: '内存使用率和已用容量。'},
    {id: 'disk', label: '磁盘', description: '根分区容量使用率。'},
    {id: 'temperature', label: '温度', description: '硬件温度传感器，可用时显示。'},
    {id: 'battery', label: '电池', description: '电池容量和充放电状态，可用时显示。'},
    {id: 'volume', label: '音量', description: '依赖 pactl，可用时显示。'},
    {id: 'brightness', label: '亮度', description: '依赖 brightnessctl，可用时显示。'},
    {id: 'time', label: '时间', description: '本地日期和时间。'},
    {id: 'weather', label: '天气', description: '第一版占位，不联网。'},
    {id: 'wifi', label: 'Wi-Fi', description: '显示并切换 Wi-Fi 状态。'},
    {id: 'bluetooth', label: '蓝牙', description: '显示并切换蓝牙电源。'},
    {id: 'night-light', label: '夜间模式', description: '显示并切换 GNOME 夜间模式。'},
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

function ensureDir(path) {
    try {
        GLib.mkdir_with_parents(path, 0o755);
        return true;
    } catch (e) {
        return false;
    }
}

function getStrv(settings, key) {
    return settings.get_strv(key);
}

function setStrv(settings, key, values) {
    settings.set_strv(key, [...new Set(values)]);
}

function setIncludes(settings, key, id, enabled) {
    const values = new Set(getStrv(settings, key));
    if (enabled)
        values.add(id);
    else
        values.delete(id);
    settings.set_strv(key, [...values]);
}

function moveModule(settings, id, direction) {
    const order = getStrv(settings, 'module-order');
    const ids = [];
    for (const module of [...order, ...MODULES.map(item => item.id)]) {
        if (MODULES.some(item => item.id === module) && !ids.includes(module))
            ids.push(module);
    }

    const index = ids.indexOf(id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= ids.length)
        return;

    [ids[index], ids[target]] = [ids[target], ids[index]];
    settings.set_strv('module-order', ids);
}

function parsePluginManifest(pluginId) {
    const manifestText = readTextFile(GLib.build_filenamev([PLUGIN_DIR, pluginId, 'manifest.json']));
    if (!manifestText)
        return {id: pluginId, name: pluginId, description: '缺少 manifest.json'};

    try {
        const manifest = JSON.parse(manifestText);
        return {
            id: manifest.id ?? pluginId,
            name: manifest.name ?? pluginId,
            version: manifest.version ?? '',
            description: manifest.description ?? '',
            permissions: manifest.permissions ?? [],
        };
    } catch (e) {
        return {id: pluginId, name: pluginId, description: `manifest 解析失败: ${e.message}`};
    }
}

function installedPlugins() {
    return listDir(PLUGIN_DIR)
        .filter(name => readTextFile(GLib.build_filenamev([PLUGIN_DIR, name, 'manifest.json'])) !== null)
        .map(name => parsePluginManifest(name));
}

function validPluginId(id) {
    return typeof id === 'string' && /^[A-Za-z0-9_.-]+$/.test(id);
}

const TopbarSuitePrefsWidget = GObject.registerClass(
class TopbarSuitePrefsWidget extends Adw.PreferencesPage {
    _init(settings, extensionPath) {
        super._init({
            title: '总览',
            icon_name: 'preferences-system-symbolic',
        });
        this._settings = settings;
        this._extensionPath = extensionPath;
        this._build();
    }

    _build() {
        const group = new Adw.PreferencesGroup({
            title: 'Topline',
            description: '一个可自定义的 GNOME 顶栏监控和插件中心。',
        });
        this.add(group);

        group.add(new Adw.ActionRow({
            title: '安装位置',
            subtitle: this._extensionPath,
        }));

        group.add(new Adw.ActionRow({
            title: '外部插件目录',
            subtitle: PLUGIN_DIR,
        }));

        const active = new Adw.ActionRow({
            title: '当前默认启用模块',
            subtitle: this._settings.get_strv('enabled-modules').join(', ') || '无',
        });
        group.add(active);
        this._settings.connect('changed::enabled-modules', () => {
            active.subtitle = this._settings.get_strv('enabled-modules').join(', ') || '无';
        });

        const note = new Adw.ActionRow({
            title: 'Wayland 提示',
            subtitle: '扩展结构、schema 或新插件代码变更后，注销再登录最稳定。',
        });
        group.add(note);
    }
});

const ModulesPage = GObject.registerClass(
class ModulesPage extends Adw.PreferencesPage {
    _init(settings) {
        super._init({
            title: '模块',
            icon_name: 'view-list-symbolic',
        });
        this._settings = settings;
        this._settingsSignals = [];
        this._rows = [];
        this._build();
    }

    _build() {
        this._group = new Adw.PreferencesGroup({
            title: '内置模块',
            description: '开关决定是否显示，上下箭头决定顶栏排序。',
        });
        this.add(this._group);
        this._rebuildRows();

        this._settingsSignals.push(this._settings.connect('changed::module-order', () => this._rebuildRows()));
        this._settingsSignals.push(this._settings.connect('changed::enabled-modules', () => this._syncSwitches()));
    }

    _clearRows() {
        for (const row of this._rows)
            this._group.remove(row);
        this._rows = [];
    }

    _orderedModules() {
        const order = this._settings.get_strv('module-order');
        const ids = [];
        for (const id of [...order, ...MODULES.map(module => module.id)]) {
            if (MODULES.some(module => module.id === id) && !ids.includes(id))
                ids.push(id);
        }
        return ids.map(id => MODULES.find(module => module.id === id));
    }

    _rebuildRows() {
        this._clearRows();
        this._switches = new Map();
        const enabled = new Set(this._settings.get_strv('enabled-modules'));
        const modules = this._orderedModules();

        for (const module of modules) {
            const row = new Adw.ActionRow({
                title: module.label,
                subtitle: module.description,
            });

            const up = new Gtk.Button({
                icon_name: 'go-up-symbolic',
                valign: Gtk.Align.CENTER,
            });
            up.connect('clicked', () => moveModule(this._settings, module.id, -1));
            row.add_suffix(up);

            const down = new Gtk.Button({
                icon_name: 'go-down-symbolic',
                valign: Gtk.Align.CENTER,
            });
            down.connect('clicked', () => moveModule(this._settings, module.id, 1));
            row.add_suffix(down);

            const toggle = new Gtk.Switch({
                active: enabled.has(module.id),
                valign: Gtk.Align.CENTER,
            });
            toggle.connect('notify::active', () => {
                setIncludes(this._settings, 'enabled-modules', module.id, toggle.active);
            });
            row.add_suffix(toggle);
            row.activatable_widget = toggle;
            this._switches.set(module.id, toggle);
            this._group.add(row);
            this._rows.push(row);
        }
    }

    _syncSwitches() {
        if (!this._switches)
            return;
        const enabled = new Set(this._settings.get_strv('enabled-modules'));
        for (const [id, toggle] of this._switches)
            toggle.active = enabled.has(id);
    }
});

const DisplayPage = GObject.registerClass(
class DisplayPage extends Adw.PreferencesPage {
    _init(settings) {
        super._init({
            title: '显示',
            icon_name: 'preferences-desktop-display-symbolic',
        });
        this._settings = settings;
        this._build();
    }

    _build() {
        const layoutGroup = new Adw.PreferencesGroup({
            title: '顶栏布局',
        });
        this.add(layoutGroup);

        const multiSwitch = new Gtk.Switch({
            active: this._settings.get_string('layout-mode') === 'multi',
            valign: Gtk.Align.CENTER,
        });
        multiSwitch.connect('notify::active', () => {
            this._settings.set_string('layout-mode', multiSwitch.active ? 'multi' : 'single');
        });
        const multiRow = new Adw.ActionRow({
            title: '多模块视觉模式',
            subtitle: '关闭时使用单个容器承载所有模块。',
            activatable_widget: multiSwitch,
        });
        multiRow.add_suffix(multiSwitch);
        layoutGroup.add(multiRow);

        const autoWidthSwitch = new Gtk.Switch({
            active: this._settings.get_boolean('auto-panel-width'),
            valign: Gtk.Align.CENTER,
        });
        this._settings.bind('auto-panel-width', autoWidthSwitch, 'active', Gio.SettingsBindFlags.DEFAULT);
        const autoWidthRow = new Adw.ActionRow({
            title: '自动调整单容器宽度',
            subtitle: '随启用模块和图标显示开关调整顶栏占位。',
            activatable_widget: autoWidthSwitch,
        });
        autoWidthRow.add_suffix(autoWidthSwitch);
        layoutGroup.add(autoWidthRow);

        const iconSwitch = new Gtk.Switch({
            active: this._settings.get_boolean('show-icons'),
            valign: Gtk.Align.CENTER,
        });
        this._settings.bind('show-icons', iconSwitch, 'active', Gio.SettingsBindFlags.DEFAULT);
        const iconRow = new Adw.ActionRow({
            title: '显示图标',
            subtitle: '关闭后只显示文本值。',
            activatable_widget: iconSwitch,
        });
        iconRow.add_suffix(iconSwitch);
        layoutGroup.add(iconRow);

        const metricsGroup = new Adw.PreferencesGroup({
            title: '尺寸和刷新',
        });
        this.add(metricsGroup);

        metricsGroup.add(this._spinRow('单容器手动宽度', 'panel-width', 160, 900, 10));
        metricsGroup.add(this._spinRow('刷新间隔', 'refresh-interval', 1, 60, 1));
        metricsGroup.add(this._spinRow('字重', 'font-weight', 300, 900, 10));
    }

    _spinRow(title, key, lower, upper, step) {
        const adjustment = new Gtk.Adjustment({
            lower,
            upper,
            step_increment: step,
            page_increment: step * 5,
            value: this._settings.get_int(key),
        });
        const spin = new Gtk.SpinButton({
            adjustment,
            numeric: true,
            valign: Gtk.Align.CENTER,
        });
        spin.connect('value-changed', () => this._settings.set_int(key, spin.get_value_as_int()));
        this._settings.connect(`changed::${key}`, () => {
            const value = this._settings.get_int(key);
            if (spin.get_value_as_int() !== value)
                spin.set_value(value);
        });

        const row = new Adw.ActionRow({title});
        row.add_suffix(spin);
        row.activatable_widget = spin;
        return row;
    }
});

const MarketPage = GObject.registerClass(
class MarketPage extends Adw.PreferencesPage {
    _init(settings) {
        super._init({
            title: '市场',
            icon_name: 'application-x-addon-symbolic',
        });
        this._settings = settings;
        this._session = new Soup.Session();
        this._build();
    }

    _build() {
        const marketGroup = new Adw.PreferencesGroup({
            title: 'GitHub 插件市场',
            description: '市场 manifest 来自固定 GitHub raw URL；插件安装后默认不信任、不启用。',
        });
        this.add(marketGroup);

        const urlEntry = new Gtk.Entry({
            text: this._settings.get_string('market-url'),
            hexpand: true,
            valign: Gtk.Align.CENTER,
        });
        urlEntry.connect('changed', () => this._settings.set_string('market-url', urlEntry.text));
        const urlRow = new Adw.ActionRow({
            title: '市场 URL',
        });
        urlRow.add_suffix(urlEntry);
        marketGroup.add(urlRow);

        const loadButton = new Gtk.Button({
            label: '刷新市场',
            valign: Gtk.Align.CENTER,
        });
        loadButton.connect('clicked', () => this._loadMarket());
        const loadRow = new Adw.ActionRow({
            title: '加载插件列表',
            subtitle: '读取 marketplace.json 并展示可安装插件。',
        });
        loadRow.add_suffix(loadButton);
        marketGroup.add(loadRow);

        this._marketStatus = new Adw.ActionRow({
            title: '市场状态',
            subtitle: '尚未加载',
        });
        marketGroup.add(this._marketStatus);

        this._marketList = new Adw.PreferencesGroup({
            title: '可安装插件',
        });
        this._marketRows = [];
        this.add(this._marketList);

        this._installedGroup = new Adw.PreferencesGroup({
            title: '已安装插件',
            description: '只有同时信任并启用的插件才会在顶栏执行。',
        });
        this._installedRows = [];
        this.add(this._installedGroup);
        this._rebuildInstalled();

        this._settings.connect('changed::trusted-plugins', () => this._rebuildInstalled());
        this._settings.connect('changed::enabled-plugins', () => this._rebuildInstalled());
    }

    _clearTrackedRows(group, rows) {
        for (const row of rows)
            group.remove(row);
        rows.length = 0;
    }

    _loadMarket() {
        const url = this._settings.get_string('market-url').trim();
        if (!url) {
            this._marketStatus.subtitle = '市场 URL 为空';
            return;
        }

        this._marketStatus.subtitle = '正在加载...';
        const message = Soup.Message.new('GET', url);
        this._session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, null, (session, result) => {
            try {
                const bytes = session.send_and_read_finish(result);
                const text = new TextDecoder().decode(bytes.get_data());
                const data = JSON.parse(text);
                const plugins = Array.isArray(data.plugins) ? data.plugins : [];
                this._showMarketPlugins(plugins);
                this._marketStatus.subtitle = `已加载 ${plugins.length} 个插件`;
            } catch (e) {
                this._clearTrackedRows(this._marketList, this._marketRows);
                this._marketStatus.subtitle = `加载失败: ${e.message}`;
            }
        });
    }

    _showMarketPlugins(plugins) {
        this._clearTrackedRows(this._marketList, this._marketRows);
        if (plugins.length === 0) {
            const row = new Adw.ActionRow({
                title: '没有插件',
                subtitle: 'marketplace.json 中没有 plugins 数组或数组为空。',
            });
            this._marketList.add(row);
            this._marketRows.push(row);
            return;
        }

        for (const plugin of plugins) {
            const row = new Adw.ActionRow({
                title: plugin.name ?? plugin.id ?? '未命名插件',
                subtitle: `${plugin.description ?? ''}${plugin.version ? `  v${plugin.version}` : ''}`,
            });
            const button = new Gtk.Button({
                label: '安装',
                valign: Gtk.Align.CENTER,
            });
            button.connect('clicked', () => this._installMarketPlugin(plugin));
            row.add_suffix(button);
            this._marketList.add(row);
            this._marketRows.push(row);
        }
    }

    _installMarketPlugin(plugin) {
        if (!plugin.id || !plugin.url) {
            this._marketStatus.subtitle = '插件缺少 id 或 url';
            return;
        }
        if (!validPluginId(plugin.id)) {
            this._marketStatus.subtitle = '插件 id 只能包含字母、数字、点、下划线和短横线';
            return;
        }

        ensureDir(MARKET_CACHE);
        ensureDir(PLUGIN_DIR);
        this._marketStatus.subtitle = `正在下载 ${plugin.name ?? plugin.id}...`;

        const message = Soup.Message.new('GET', plugin.url);
        this._session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, null, (session, result) => {
            try {
                const bytes = session.send_and_read_finish(result);
                const data = bytes.get_data();
                if (plugin.sha256) {
                    const checksum = GLib.compute_checksum_for_data(GLib.ChecksumType.SHA256, data);
                    if (checksum !== plugin.sha256)
                        throw new Error('sha256 校验失败');
                }

                const zipPath = GLib.build_filenamev([MARKET_CACHE, `${plugin.id}.zip`]);
                GLib.file_set_contents(zipPath, data);

                const target = GLib.build_filenamev([PLUGIN_DIR, plugin.id]);
                runCommand(['rm', '-rf', target]);
                ensureDir(target);
                const unzipResult = runCommand(['unzip', '-o', zipPath, '-d', target]);
                if (unzipResult === null)
                    throw new Error('解压失败，请确认插件包是 zip');

                this._marketStatus.subtitle = `${plugin.name ?? plugin.id} 已安装，默认未信任未启用`;
                this._rebuildInstalled();
            } catch (e) {
                this._marketStatus.subtitle = `安装失败: ${e.message}`;
            }
        });
    }

    _rebuildInstalled() {
        this._clearTrackedRows(this._installedGroup, this._installedRows);
        ensureDir(PLUGIN_DIR);
        const trusted = new Set(this._settings.get_strv('trusted-plugins'));
        const enabled = new Set(this._settings.get_strv('enabled-plugins'));
        const plugins = installedPlugins();

        if (plugins.length === 0) {
            const row = new Adw.ActionRow({
                title: '没有已安装插件',
                subtitle: PLUGIN_DIR,
            });
            this._installedGroup.add(row);
            this._installedRows.push(row);
            return;
        }

        for (const plugin of plugins) {
            const row = new Adw.ActionRow({
                title: plugin.name,
                subtitle: `${plugin.description}${plugin.permissions?.length ? `  权限: ${plugin.permissions.join(', ')}` : ''}`,
            });

            const trust = new Gtk.Switch({
                active: trusted.has(plugin.id),
                valign: Gtk.Align.CENTER,
            });
            trust.connect('notify::active', () => {
                setIncludes(this._settings, 'trusted-plugins', plugin.id, trust.active);
                if (!trust.active)
                    setIncludes(this._settings, 'enabled-plugins', plugin.id, false);
            });
            row.add_suffix(trust);

            const enable = new Gtk.Switch({
                active: enabled.has(plugin.id),
                sensitive: trusted.has(plugin.id),
                valign: Gtk.Align.CENTER,
            });
            enable.connect('notify::active', () => {
                if (trusted.has(plugin.id))
                    setIncludes(this._settings, 'enabled-plugins', plugin.id, enable.active);
            });
            row.add_suffix(enable);
            this._installedGroup.add(row);
            this._installedRows.push(row);
        }
    }
});

const AboutPage = GObject.registerClass(
class AboutPage extends Adw.PreferencesPage {
    _init() {
        super._init({
            title: '关于',
            icon_name: 'help-about-symbolic',
        });

        const group = new Adw.PreferencesGroup({
            title: 'Topline',
        });
        this.add(group);
        group.add(new Adw.ActionRow({
            title: '版本',
            subtitle: '1',
        }));
        group.add(new Adw.ActionRow({
            title: '插件 API',
            subtitle: 'createModule(context): enable/disable/update/toggle/destroy/getText',
        }));
        group.add(new Adw.ActionRow({
            title: '安全策略',
            subtitle: '第三方插件安装后默认不信任、不启用；信任后 JS 会在扩展进程内执行。',
        }));
    }
});

export default class TopbarSuitePreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        window.set_default_size(760, 640);
        window.set_can_navigate_back(true);

        const settings = this.getSettings();
        window.add(new TopbarSuitePrefsWidget(settings, this.path));
        window.add(new ModulesPage(settings));
        window.add(new DisplayPage(settings));
        window.add(new MarketPage(settings));
        window.add(new AboutPage());
    }
}
