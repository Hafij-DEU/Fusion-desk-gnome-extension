// Fusion Desk - all-in-one panel, taskbar and start menu for GNOME Shell.
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {PanelLayout} from './lib/panelLayout.js';
import {StartMenu} from './lib/startMenu.js';
import {AppsButton, Taskbar} from './lib/taskbar.js';
import {TrayOverflow} from './lib/trayOverflow.js';
import {PipOnTop} from './lib/pip.js';
import {RegionPip} from './lib/regionPip.js';
import {ScreenText} from './lib/ocr.js';
import {WindowTitle} from './lib/windowTitle.js';
import {Workspaces} from './lib/workspaces.js';
import {MediaControls} from './lib/media.js';
import {SysMonitor} from './lib/sysMonitor.js';
import {ClipboardHistory} from './lib/clipboard.js';
import {ScreenshotButton, ShowDesktop} from './lib/buttons.js';
import {Clock} from './lib/clock.js';
import {Caffeine} from './lib/caffeine.js';
import {MobileHotspot} from './lib/hotspot.js';
import {AutoHide} from './lib/autohide.js';
import {SecondaryPanels} from './lib/multiMonitor.js';
import {AppHubButton, destroyStore} from './lib/menu/appHub.js';
import {Indicators} from './lib/indicators.js';
import {Battery} from './lib/battery.js';
import {TrayTint} from './lib/trayTint.js';
import {WallpaperBlur} from './lib/wallpaperBlur.js';
import {DesktopLabels} from './lib/desktopLabels.js';
import {OverviewBlur} from './lib/overviewBlur.js';
import {AddToDesktopMenus} from './lib/addToDesktop.js';
import {Tweaks} from './lib/tweaks.js';
import {HarborBlur, WindowBlur} from './lib/windowBlur.js';
import {ChargeLimit} from './lib/chargeLimit.js';
import {DesktopFeatures} from './lib/desktop/index.js';
import {watchSystemStyle} from './lib/style.js';
import {cleanupGlass} from './lib/glass.js';
import {PortalShortcuts} from './lib/portalShortcuts.js';
import {TaskView, SearchButton} from './lib/searchTaskView.js';
import {ControlCentreButton, LauncherButton} from './lib/desktop/panelButtons.js';
import {dailyPoint} from './lib/restorePoints.js';
import {showWhatsNewOnUpdate} from './lib/whatsNew.js';
import {Updater} from './lib/updater.js';

// Modules that own a panel actor. `keys` are setting prefixes that force a rebuild.
const MODULES = {
    // Menu content settings apply live inside MenuHost; these rebuild the button/shortcuts.
    menu: {cls: StartMenu, visible: 'menu-visible',
        keys: ['menu-icon', 'menu-label', 'super-key', 'menu-button-', 'menu-hotkey', 'menu-runner-hotkey', 'deepin-start', 'icons-follow-accent']},
    apps: {cls: AppsButton, visible: 'apps-visible', keys: ['taskbar-icon-size', 'apps-icon', 'icons-follow-accent']},
    taskbar: {cls: Taskbar, visible: 'taskbar-visible', keys: ['taskbar-', 'multi-monitor', 'settings-button']},
    title: {cls: WindowTitle, visible: 'title-visible', keys: []},
    workspaces: {cls: Workspaces, visible: 'workspaces-visible', keys: []},
    media: {cls: MediaControls, visible: 'media-visible', keys: ['media-']},
    // Readout toggles (sysmon-cpu, ...) apply live inside the module.
    sysmon: {cls: SysMonitor, visible: 'sysmon-visible', keys: ['sysmon-interval']},
    // Always built (history + Super+V); clipboard-visible only shows/hides the icon.
    clipboard: {cls: ClipboardHistory, visible: null, keys: ['clipboard-visible', 'clipboard-super-v']},
    apphub: {cls: AppHubButton, visible: 'apphub-visible', keys: []},
    screenshot: {cls: ScreenshotButton, visible: 'screenshot-visible', keys: []},
    // Other apps' tray icons behind a "show hidden icons" arrow (pins apply live).
    overflow: {cls: TrayOverflow, visible: 'overflow-visible', keys: ['panel-position']},
    desktop: {cls: ShowDesktop, visible: 'desktop-visible', keys: []},
    // Buttons of optional features, placed around the start button (see extraElements()).
    // Reefora Settings app (only while installed), right after the start button.
    winsearch: {cls: SearchButton, visible: null, searchTaskView: true, keys: ['windows-search', 'windows-extras-in-fusion']},
    taskview: {cls: TaskView, visible: 'windows-task-view', searchTaskView: true, keys: ['windows-extras-in-fusion']},
    dlauncher: {cls: LauncherButton, visible: null, feature: 'launcher', keys: ['deepin-launcher-icon', 'deepin-start', 'panel-height']},
    dcontrol: {cls: ControlCentreButton, visible: null, feature: 'control', keys: ['deepin-control-button', 'deepin-control-position']},
    // Not placed in the layout.
    clock: {cls: Clock, visible: null, keys: ['clock-']},
    caffeine: {cls: Caffeine, visible: 'caffeine-visible', keys: []},
    hotspot: {cls: MobileHotspot, visible: 'hotspot-visible', keys: []},
    // Picture-in-picture windows and chosen apps stay on top (options apply live).
    pip: {cls: PipOnTop, visible: null, keys: ['ontop-hotkey']},
    // Super+Alt+P: picture-in-picture of a screen area (lib/linux-pip).
    regionpip: {cls: RegionPip, visible: null, keys: ['region-pip-hotkey']},
    ocr: {cls: ScreenText, visible: null, keys: ['ocr-hotkey']},
    // Other apps' tray icons in the status-icon colour.
    traytint: {cls: TrayTint, visible: null, keys: ['tray-app-icons']},
    // Wallpaper blurs while windows are open on its monitor.
    // Desktop icon label colour that fits the Lumina Blush wallpaper.
    desklabels: {cls: DesktopLabels, visible: null, keys: []},
    wallblur: {cls: WallpaperBlur, visible: 'wallpaper-blur', keys: ['wallpaper-blur-strength']},
    // Blurred wallpaper behind the overview and app grid, frosted app folders.
    overviewblur: {cls: OverviewBlur, visible: 'overview-blur', keys: ['overview-blur-strength']},
    // "Add to Desktop" in GNOME's app menus (app grid, dash, taskbar).
    addtodesktop: {cls: AddToDesktopMenus, visible: 'add-to-desktop', keys: []},
    // Blurred, see-through windows for the chosen apps.
    windowblur: {cls: WindowBlur, visible: 'window-blur', keys: ['window-blur-']},
    // Blur behind Harbor apps, which draw their own see-through glass.
    harborblur: {cls: HarborBlur, visible: 'harbor-glass-blur', keys: ['glass-style', 'glass-blush']},
    // Attention focus, workspace popup, animation speed.
    tweaks: {cls: Tweaks, visible: null, keys: ['tweak-']},
    // Stops charging at the chosen level (needs the one-time charge helper setup).
    chargelimit: {cls: ChargeLimit, visible: 'charge-limit', keys: ['charge-limit-percent', 'charge-helper-ready']},
    // Coloured battery with the percentage inside (in GNOME's status area).
    battery: {cls: Battery, visible: null, keys: ['battery-style', 'battery-standalone', 'hidden-indicators']},
    // Hides chosen built-in status icons.
    indicators: {cls: Indicators, visible: null, keys: ['hidden-indicators']},
    autohide: {cls: AutoHide, visible: null,
        keys: ['intellihide', 'intellihide-mode', 'dynamic-opacity', 'panel-position', 'panel-height', 'panel-opacity']},
    // Start button + per-monitor taskbar on every non-primary monitor.
    multimon: {cls: SecondaryPanels, visible: 'multi-monitor',
        keys: ['layout', 'panel-', 'taskbar-', 'menu-visible', 'menu-icon', 'menu-label', 'menu-button-', 'icons-follow-accent', 'accent-gradient', 'accent-gradient-', 'glass-']},
};

// Fusion hides its own widget when one of these extensions is enabled, so the
// panel does not show the same thing twice (setting: avoid-duplicates).
const DUPLICATES = {
    sysmon: [
        'system-monitor@gnome-shell-extensions.gcampax.github.com', 'Vitals@CoreCoding.com',
        'Resource_Monitor@Ory0n', 'system-monitor-next@paradoxxx.zero.gmail.com',
        'System_Monitor@bghome.gmail.com', 'multicore-system-monitor@igrek.dev', 'system-monitor-tray@lsb.codes',
    ],
    clipboard: ['clipboard-history@alexsaveau.dev', 'clipboard-indicator@tudmotu.com'],
    caffeine: ['caffeine@patapon.info'],
    overviewblur: ['blur-my-shell@aunetx'],
    addtodesktop: ['add-to-desktop@tommimon.github.com'],
    windowblur: ['blur-my-shell@aunetx'],
    tweaks: ['just-perfection-desktop@just-perfection'],
    clock: ['date-menu-formatter@marcinjakubowski.github.com', 'panel-date-format@keiii.github.com'],
};

// Extensions that replace the same panel. Running both leaves the primary
// monitor without a panel, so Fusion stays idle while one of these is enabled.
const CONFLICTS = {
    'dash-to-panel@jderose9.github.com': 'Dash to Panel',
};

const LAYOUT_KEYS = ['layout', 'activities-visible', 'panel-', 'pill-', 'hide-overview-dash', 'deepin-floating-taskbar', 'accent-gradient', 'accent-gradient-', 'icons-follow-accent', 'windows-extras-in-fusion', 'glass-', 'menu-gap'];

export default class FusionDeskExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        // One automatic restore point a day, once the session has settled.
        this._dailyPointId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 60, () => {
            this._dailyPointId = 0;
            dailyPoint(this._settings);
            return GLib.SOURCE_REMOVE;
        });
        // First run of a new version: open "What's new" once.
        this._whatsNewCleanup = showWhatsNewOnUpdate(this, this._settings);
        // Once a day: offer a newer version.
        this._updater = new Updater(this, this._settings);
        // State that survives module rebuilds (e.g. clipboard history, timers).
        this.state = {};
        this._running = false;

        const extensionsChanged = () => {
            // True only while running (it starts Fusion Desk when nothing conflicts).
            if (this._syncConflict()) {
                Object.keys(DUPLICATES).forEach(n => this._pending.add(n));
                this._onChanged('@duplicates');
            }
        };
        global.settings.connectObject('changed::enabled-extensions', extensionsChanged,
            'changed::disabled-extensions', extensionsChanged, this);
        this._syncConflict();
    }

    /** UUID of an enabled extension that also replaces the panel, if any. */
    _conflict() {
        if (global.settings.get_boolean('disable-user-extensions'))
            return null;
        const enabled = global.settings.get_strv('enabled-extensions');
        const disabled = global.settings.get_strv('disabled-extensions');
        return Object.keys(CONFLICTS).find(uuid => enabled.includes(uuid) && !disabled.includes(uuid)) ?? null;
    }

    /** Start or stop the panel depending on conflicts. Returns true when no conflict. */
    _syncConflict() {
        const conflict = this._conflict();
        if (conflict) {
            if (this._running)
                this._stop();
            this._notifyConflict(conflict);
            return false;
        }
        this._conflictNotification?.destroy();
        if (!this._running)
            this._start();
        return true;
    }

    _notifyConflict(uuid) {
        if (this._conflictNotification)
            return;
        const name = CONFLICTS[uuid];
        const source = MessageTray.getSystemSource();
        const n = new MessageTray.Notification({
            source,
            title: `Fusion Desk is paused: ${name} is enabled`,
            body: `Both replace the panel. Turn ${name} off in the Extensions app to use Fusion Desk (it already includes the taskbar), or turn Fusion Desk off.`,
            urgency: MessageTray.Urgency.CRITICAL,
            iconName: 'dialog-warning-symbolic',
        });
        const extensionsApp = Shell.AppSystem.get_default().lookup_app('org.gnome.Extensions.desktop');
        if (extensionsApp)
            n.addAction('Open Extensions', () => extensionsApp.activate());
        n.connectObject('destroy', () => {
            if (this._conflictNotification === n)
                this._conflictNotification = null;
        }, this);
        this._conflictNotification = n;
        source.addNotification(n);
    }

    _start() {
        this._running = true;
        this._settings.connectObject('changed', (_s, key) => this._onSettingChanged(key), this);
        // App launcher, control centre, desktop organizer and the theme
        // switches (lib/desktop/); each part follows its own setting.
        try {
            this._features = new DesktopFeatures(this);
        } catch (e) {
            console.error('Fusion Desk: launcher / control centre failed', e);
            this._features?.destroy();
            this._features = null;
        }
        // App shortcuts from the Global Shortcuts portal keep working while
        // the start menu, launcher or overview is open.
        try {
            this._portalShortcuts = new PortalShortcuts();
        } catch (e) {
            console.error('Fusion Desk: portal shortcuts failed', e);
            this._portalShortcuts?.destroy();
            this._portalShortcuts = null;
        }
        this._startFusion();
    }

    _startFusion() {
        this._modules = {};
        this._pending = new Set();
        this._layout = new PanelLayout(this);

        for (const name of Object.keys(MODULES))
            this._build(name);
        this._layout.arrange(this._actors());
        // Light / dark taskbar follows the system style: same as changing panel-theme.
        this._unwatchStyle = watchSystemStyle(() => this._onChanged('panel-theme'));
    }

    _stop() {
        this._running = false;
        this._settings.disconnectObject(this);
        if (this._idleId)
            GLib.source_remove(this._idleId);
        this._idleId = 0;
        this._unwatchStyle?.();
        this._unwatchStyle = null;
        if (this._modules) {
            for (const name of Object.keys(this._modules).reverse())
                this._destroyModule(name);
            destroyStore();
            this._layout.destroy();
        }
        this._layout = null;
        this._modules = null;
        this._pending = null;
        this._features?.destroy();
        this._features = null;
        this._portalShortcuts?.destroy();
        this._portalShortcuts = null;
        cleanupGlass();
    }

    _onSettingChanged(key) {
        this._features?.onSettingChanged(key);
        this._onChanged(key);
    }

    /** Name of an enabled extension that already provides this module, if any. */
    duplicateOf(name) {
        if (!DUPLICATES[name] || !this._settings.get_boolean('avoid-duplicates'))
            return null;
        const enabled = global.settings.get_strv('enabled-extensions');
        const disabled = global.settings.get_strv('disabled-extensions');
        return DUPLICATES[name].find(uuid =>
            enabled.includes(uuid) && !disabled.includes(uuid) && Main.extensionManager.lookup(uuid)) ?? null;
    }

    disable() {
        if (this._dailyPointId) {
            GLib.source_remove(this._dailyPointId);
            this._dailyPointId = 0;
        }
        this._whatsNewCleanup?.();
        this._whatsNewCleanup = null;
        this._updater?.destroy();
        this._updater = null;
        global.settings.disconnectObject(this);
        if (this._running)
            this._stop();
        this._conflictNotification?.destroy();
        this._conflictNotification = null;
        this.state = null;
        this._settings = null;
    }

    get settings() {
        return this._settings;
    }

    /** Taskbar background (PanelLayout knows whether it floats). */
    setPanelBackground(alpha, extra = '') {
        this._layout?.setBackground(alpha, extra);
    }

    /** App launcher, control centre and desktop organizer (lib/desktop/). */
    get features() {
        return this._features ?? null;
    }

    /** Search and Task View buttons after the start button. */
    get searchTaskViewOn() {
        return this._settings.get_boolean('windows-extras-in-fusion');
    }

    /**
     * Whether an optional feature is on. Each has its own setting (presets in
     * lib/presets.js only write these settings).
     */
    featureOn(id) {
        const s = this._settings;
        switch (id) {
        case 'launcher':
            return s.get_string('deepin-start') !== 'FUSION';
        case 'control':
            return s.get_boolean('deepin-control-button');
        case 'organizer':
            return s.get_boolean('deepin-organizer');
        case 'floating':
            return s.get_boolean('deepin-floating-taskbar');
        default:
            // Accent colour and icon themes act when a value is chosen.
            return true;
        }
    }

    /** The start button itself opens the app launcher (one start button). */
    get launcherOnStartButton() {
        return this.featureOn('launcher') && this._settings.get_string('deepin-start') === 'DEEPIN';
    }

    /**
     * Extra buttons placed around the user's layout: after the start menu, at the
     * left edge, before the system menu (tray) and after it (standalone battery).
     */
    extraElements() {
        const afterMenu = [];
        const beforeQuick = [];
        const leftEdge = [];
        // Standalone battery right after the system menu.
        const afterQuick = this._settings.get_boolean('battery-standalone') ? ['battery'] : [];
        if (this.searchTaskViewOn)
            afterMenu.push('winsearch', 'taskview');
        if (this.featureOn('launcher') && !this.launcherOnStartButton)
            afterMenu.push('dlauncher');
        // The control centre button follows the start button, sits at the left edge
        // or in the tray (on the clock it has no button of its own).
        if (this.featureOn('control')) {
            const where = this._settings.get_string('deepin-control-position');
            if (where === 'START')
                afterMenu.push('dcontrol');
            else if (where === 'LEFT')
                leftEdge.push('dcontrol');
            else if (where === 'TRAY')
                beforeQuick.push('dcontrol');
        }
        return {afterMenu, beforeQuick, afterQuick, leftEdge};
    }

    toggleStartMenu() {
        this._modules?.menu?._button?.toggle();
    }

    /** The actor that currently draws the main panel (our row while enabled). */
    get panelActor() {
        return this._layout?.row ?? null;
    }

    get panelAtBottom() {
        return this._settings.get_string('panel-position') === 'BOTTOM';
    }

    _actors() {
        const actors = {};
        for (const [name, mod] of Object.entries(this._modules)) {
            if (mod.actor)
                actors[name] = mod.actor;
        }
        return actors;
    }

    _build(name) {
        const def = MODULES[name];
        if (def.feature && !this.featureOn(def.feature))
            return;
        if (def.searchTaskView && !this.searchTaskViewOn)
            return;
        if (def.visible && !this.settings.get_boolean(def.visible))
            return;
        if (this.duplicateOf(name))
            return;
        try {
            this._modules[name] = new def.cls(this);
        } catch (e) {
            console.error(`Fusion Desk: failed to build ${name}`, e);
        }
    }

    _destroyModule(name) {
        try {
            this._modules[name]?.destroy();
        } catch (e) {
            console.error(`Fusion Desk: failed to destroy ${name}`, e);
        }
        delete this._modules[name];
    }

    _onChanged(key) {
        // The desktop features write their saved-theme keys while starting, before the modules exist.
        if (!this._pending)
            return;
        const matches = prefix => key === prefix || (prefix.endsWith('-') && key.startsWith(prefix));

        for (const [name, def] of Object.entries(MODULES)) {
            if (key === def.visible || def.keys.some(matches) || (key === 'avoid-duplicates' && DUPLICATES[name]))
                this._pending.add(name);
        }
        if (LAYOUT_KEYS.some(matches))
            this._pending.add('@layout');

        if (this._pending.size && !this._idleId) {
            this._idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                this._idleId = 0;
                this._flush();
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _flush() {
        const pending = [...this._pending];
        this._pending.clear();
        for (const name of pending) {
            if (name === '@layout')
                continue;
            this._destroyModule(name);
            this._build(name);
        }
        this._layout.apply();
        this._layout.arrange(this._actors());
    }
}
