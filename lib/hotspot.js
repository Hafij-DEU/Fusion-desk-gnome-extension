// Mobile Hotspot: Quick Settings toggle backed by Harbor's concurrent hostapd hotspot
// (~/.local/bin/harbor-hotspot-ctl + /run/harbor-hotspot), keeping router Wi-Fi connected.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {QuickMenuToggle, SystemIndicator} from 'resource:///org/gnome/shell/ui/quickSettings.js';

import {settingsCommand} from './reeforaSettings.js';

const STATE_DIR = '/run/harbor-hotspot';
const CFG_PATH = GLib.build_filenamev([GLib.get_home_dir(), '.config', 'harbor', 'hotspot.json']);

function findCtlPath(extPath) {
    const bundled = extPath ? `${extPath}/lib/harbor-hotspot-ctl` : '';
    if (bundled && GLib.file_test(bundled, GLib.FileTest.IS_EXECUTABLE))
        return bundled;
    return GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'harbor-hotspot-ctl']);
}

function readText(path) {
    try {
        const [ok, bytes] = GLib.file_get_contents(path);
        if (!ok)
            return '';
        return new TextDecoder('utf-8').decode(bytes).trim();
    } catch {
        return '';
    }
}

function readState() {
    let ssid = 'Harbor-Hotspot';
    let password = '';
    const cfgRaw = readText(CFG_PATH);
    if (cfgRaw) {
        try {
            const cfg = JSON.parse(cfgRaw);
            if (cfg.ssid)
                ssid = String(cfg.ssid);
            if (cfg.password)
                password = String(cfg.password);
        } catch { /* ignore */ }
    }
    const iface = readText(`${STATE_DIR}/iface`);
    const pid = readText(`${STATE_DIR}/hostapd.pid`);
    const active = Boolean(
        iface && pid &&
        GLib.file_test(`/proc/${pid}`, GLib.FileTest.IS_DIR) &&
        GLib.file_test(`/sys/class/net/${iface}`, GLib.FileTest.EXISTS)
    );
    if (active) {
        ssid = readText(`${STATE_DIR}/ssid`) || ssid;
        password = readText(`${STATE_DIR}/password`) || password;
    }
    return {active, ssid, password};
}

const HotspotIndicator = GObject.registerClass(
class FusionHotspotIndicator extends SystemIndicator {
    _init(ext) {
        super._init();
        this._ctlPath = findCtlPath(ext?.path);
        this._busy = false;
        this._destroyed = false;
        this._state = readState();

        this._indicator = this._addIndicator();
        this._indicator.icon_name = 'network-wireless-hotspot-symbolic';

        const toggle = this._toggle = new QuickMenuToggle({
            title: 'Hotspot',
            iconName: 'network-wireless-hotspot-symbolic',
            toggleMode: true,
        });
        toggle.menu.setHeader('network-wireless-hotspot-symbolic', 'Mobile Hotspot', 'Wi-Fi + Hotspot together');

        this._ssidItem = new PopupMenu.PopupMenuItem('', {reactive: false});
        this._passItem = new PopupMenu.PopupMenuItem('', {reactive: false});
        this._copyItem = new PopupMenu.PopupMenuItem('Copy password');
        this._copyItem.connect('activate', () => {
            if (this._state.password)
                St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, this._state.password);
        });
        this._settingsItem = new PopupMenu.PopupMenuItem('Network Settings…');
        this._settingsItem.connect('activate', () => {
            try {
                Gio.Subprocess.new([settingsCommand()], Gio.SubprocessFlags.NONE);
            } catch { /* ignore */ }
        });

        toggle.menu.addMenuItem(this._ssidItem);
        toggle.menu.addMenuItem(this._passItem);
        toggle.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        toggle.menu.addMenuItem(this._copyItem);
        toggle.menu.addMenuItem(this._settingsItem);

        this._clickedId = toggle.connect('clicked', () => this._onToggle());
        this.quickSettingsItems.push(toggle);

        this._refresh();
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 5, () => {
            if (!this._busy)
                this._refresh();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _refresh() {
        this._state = readState();
        this._indicator.visible = this._state.active;
        this._toggle.checked = this._state.active;
        this._toggle.subtitle = this._state.active ? this._state.ssid : 'Off';
        this._ssidItem.label.text = `Network: ${this._state.ssid}`;
        this._passItem.label.text = this._state.password ? `Password: ${this._state.password}` : 'Password: —';
        this._copyItem.visible = Boolean(this._state.password);
    }

    _onToggle() {
        if (this._busy) {
            this._toggle.checked = this._state.active;
            return;
        }
        const wantOn = !this._state.active;
        this._busy = true;
        this._toggle.checked = wantOn;
        this._toggle.subtitle = wantOn ? 'Starting…' : 'Stopping…';
        try {
            const proc = Gio.Subprocess.new(
                [this._ctlPath, wantOn ? 'on' : 'off'],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE
            );
            proc.communicate_utf8_async(null, null, (p, res) => {
                this._busy = false;
                if (this._destroyed)
                    return;
                try {
                    const [, , stderr] = p.communicate_utf8_finish(res);
                    if (!p.get_successful() && stderr?.trim())
                        Main.notify('Mobile Hotspot', stderr.trim());
                } catch (e) {
                    console.error('Fusion Desk: hotspot toggle failed', e);
                }
                this._refresh();
            });
        } catch (e) {
            this._busy = false;
            console.error('Fusion Desk: could not launch harbor-hotspot-ctl', e);
            this._refresh();
        }
    }

    destroy() {
        this._destroyed = true;
        if (this._timerId)
            GLib.source_remove(this._timerId);
        this._timerId = 0;
        if (this._clickedId)
            this._toggle.disconnect(this._clickedId);
        this._toggle.menu.destroy();
        this.quickSettingsItems.forEach(i => i.destroy());
        super.destroy();
    }
});

export class MobileHotspot {
    constructor(ext) {
        this._indicator = new HotspotIndicator(ext);
        const qs = Main.panel.statusArea.quickSettings;
        qs.addExternalIndicator(this._indicator);
        this._placeAfterWifi(qs);
        this._idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._idleId = 0;
            this._placeAfterWifi(qs);
            return GLib.SOURCE_REMOVE;
        });
    }

    _placeAfterWifi(qs) {
        const toggle = this._indicator?._toggle;
        const grid = qs?.menu?._grid;
        if (!toggle || !grid || toggle.get_parent() !== grid)
            return;
        const wifiToggle =
            qs._network?._wirelessToggle ??
            qs._network?.quickSettingsItems?.find(i => i.get_parent?.() === grid) ??
            grid.get_children().find(c => c !== toggle && /wi-?fi/i.test(c.title ?? ''));
        if (wifiToggle && wifiToggle.get_parent() === grid)
            grid.set_child_above_sibling(toggle, wifiToggle);
    }

    destroy() {
        if (this._idleId) {
            GLib.source_remove(this._idleId);
            this._idleId = 0;
        }
        this._indicator.destroy();
    }
}
