// Shared look helpers: light / dark style, glass settings and fills,
// accent-coloured icons, and keeping background blur fresh.
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import {gradientPartner} from './glass.js';

const IFACE = 'org.gnome.desktop.interface';

/** True when GNOME's style (Settings → Appearance) is dark. */
export function prefersDark() {
    return new Gio.Settings({schema_id: IFACE}).get_string('color-scheme') === 'prefer-dark';
}

/** Whether the taskbar uses the light palette (setting panel-theme: AUTO / LIGHT / DARK). */
export function panelIsLight(settings) {
    const theme = settings.get_string('panel-theme');
    if (theme !== 'AUTO')
        return theme === 'LIGHT';
    return !prefersDark();
}

/** RGB triple of the taskbar background for rgba(). */
export function panelRgb(settings) {
    return panelIsLight(settings) ? '246, 246, 250' : '22, 22, 26';
}

/**
 * Background CSS for a surface whose plain colour is `base`: a vertical
 * gradient that starts with some of the system accent colour mixed in
 * (setting accent-gradient), or just the colour. -st-accent-color keeps it
 * live when the accent changes.
 */
// PLANNER glass (spec: ~/Music/apps/glass-theme/PLANNER-SPEC.md). Harbor and
// the user's other apps paint the same colours from ~/.config/harbor/glass*.
export const PLANNER_INDIGO = 'rgba(99, 102, 241, 1)';
export const PLANNER_PURPLE = 'rgba(139, 92, 246, 1)'; // violet #8b5cf6 (palette v2)

export function accentFill(settings, base, amount = 24, minGlass = 0) {
    const glass = Math.max(glassLevel(settings), minGlass);
    const accent = settings.get_boolean('accent-gradient');
    if (!glass && !accent)
        return `background-color: ${base};`;
    const mix = (color, into, pct) => `st-mix(${color}, ${into}, ${Math.round(pct)}%)`;
    const WHITE = 'rgba(255, 255, 255, 1)';
    const BLACK = 'rgba(0, 0, 0, 1)';
    const k = glass === 2 ? 1 : 0.6;
    let top = base, end = base, dir = 'vertical';
    let tinted = false;
    if (glass) {
        switch (glassStyle(settings)) {
        case 'FROSTED': // milky all over, a little brighter at the top
            top = mix(WHITE, base, 30 * k);
            end = mix(WHITE, base, 16 * k);
            break;
        case 'GEL': // bright candy top, deeper bottom
            top = mix(WHITE, base, 42 * k);
            end = mix(BLACK, base, 12 * k);
            break;
        case 'TINTED': // coloured glass in the accent colour
            top = mix('-st-accent-color', base, 38 * k);
            end = mix('-st-accent-color', base, 14 * k);
            tinted = true;
            break;
        case 'SMOKE': // dark smoked glass
            top = mix(BLACK, base, 8 * k);
            end = mix(BLACK, base, 28 * k);
            break;
        case 'HALO': // soft glow in the middle
            dir = 'radial';
            top = mix(WHITE, base, 26 * k);
            break;
        case 'GLOW': // smoked glass; the coloured lights are in the glass picture
            top = mix(BLACK, base, 12 * k);
            end = mix(BLACK, base, 26 * k);
            break;
        case 'PLANNER': // Daily Routine Planner look: indigo to purple glass
            top = mix(PLANNER_INDIGO, base, 18 * k);
            end = mix(PLANNER_PURPLE, base, 14 * k);
            tinted = true;
            break;
        default: // CLEAR: lighter top fading down
            top = mix(WHITE, base, 20 * k);
        }
    }
    // Accent gradient: some accent mixed into the top (or left side, or
    // centre) on top of that; two-colour kinds blend a second colour into
    // the far end.
    if (accent && !tinted) {
        const kind = settings.get_string('accent-gradient-style');
        const strength = amount * settings.get_int('accent-gradient-strength') / 50;
        top = mix('-st-accent-color', top, strength);
        const partner = gradientPartner(kind);
        if (partner)
            end = mix(`rgba(${partner.join(', ')}, 1)`, end, strength * 0.8);
        if (kind === 'SIDE')
            dir = 'horizontal';
        else if (kind === 'CENTER')
            dir = 'radial';
    }
    return `background-color: ${base}; background-gradient-direction: ${dir}; ` +
        `background-gradient-start: ${top}; background-gradient-end: ${end};`;
}

/** Glass effect strength: 0 off, 1 soft, 2 strong (setting glass-effect). */
export function glassLevel(settings) {
    return {SOFT: 1, STRONG: 2}[settings.get_string('glass-effect')] ?? 0;
}

/** Glass variant: CLEAR, FROSTED, GEL, TINTED, SMOKE, HALO, GLOW or PLANNER (setting glass-style). */
export function glassStyle(settings) {
    return settings.get_string('glass-style');
}

/**
 * Blush: real see-through frosted glass. The wallpaper shows through,
 * blurred, under a thin white veil (like a glass card on a busy backdrop).
 * Its own switch (glass-blush), for every glass style and Lumina colour set;
 * the older BLUSH choice of the Lumina colours turns it on as well.
 */
export function luminaSeeThrough(settings) {
    return settings.get_boolean('glass-blush') ||
        (glassStyle(settings) === 'PLANNER' &&
            settings.get_string('glass-lumina') === 'COLOURFUL' &&
            settings.get_string('glass-lumina-colours') === 'BLUSH');
}

/** Blur radius behind glass surfaces for the current variant. */
export function glassBlur(settings) {
    if (luminaSeeThrough(settings))
        return 30;
    return {FROSTED: 60, SMOKE: 24, GEL: 36, GLOW: 48, PLANNER: 24}[glassStyle(settings)] ?? 30;
}

/** Call `callback` whenever the system light / dark style changes; returns a disconnect function. */
export function watchSystemStyle(callback) {
    const iface = new Gio.Settings({schema_id: IFACE});
    const id = iface.connect('changed::color-scheme', () => callback());
    return () => iface.disconnect(id);
}

const DECLARATIONS = 'uniform vec4 fusion_accent;';
// Keep the image's shape (alpha), paint it in the accent colour (premultiplied).
const CODE = 'cogl_color_out.rgb = fusion_accent.rgb * cogl_color_out.a;';

const AccentTintEffect = GObject.registerClass(
class FusionAccentTintEffect extends Shell.GLSLEffect {
    _init() {
        super._init();
        this._location = this.get_uniform_location('fusion_accent');
    }

    vfunc_build_pipeline() {
        this.add_glsl_snippet(Cogl.SnippetHook.FRAGMENT, DECLARATIONS, CODE, false);
    }

    setColor(color) {
        // Cogl.Color channels are 0–255 bytes on some versions, 0–1 floats on others.
        const scale = Math.max(color.red, color.green, color.blue) > 1 ? 255 : 1;
        this.set_uniform_float(this._location, 4, [color.red / scale, color.green / scale, color.blue / scale, 1]);
        this.queue_repaint();
    }
});

/**
 * Paint an icon (theme icon or image, e.g. the start or apps button) in the
 * system accent colour when the icons-follow-accent setting is on. Follows
 * accent changes live and cleans up with the actor.
 */
export function tintWithAccent(actor, settings) {
    if (!settings.get_boolean('icons-follow-accent'))
        return;
    // The actor's CSS colour is -st-accent-color; its theme node turns that
    // into real RGB and is restyled (style-changed) when the accent changes.
    actor.add_style_class_name('fusion-accent-fg');
    tintWithForeground(actor);
}

/**
 * Paint any icon (also full-colour app images) in its own CSS text colour,
 * e.g. app tray icons in the same colour as the other status icons.
 */
export function tintWithForeground(actor) {
    if (actor.get_effect('fusion-accent-tint'))
        return;
    const effect = new AccentTintEffect();
    actor.add_effect_with_name('fusion-accent-tint', effect);
    const sync = () => {
        if (actor.get_stage())
            effect.setColor(actor.get_theme_node().get_foreground_color());
    };
    actor._fusionTintIds = [actor.connect('style-changed', sync), actor.connect('notify::mapped', sync)];
    sync();
}

/** Undo tintWithForeground (for actors that outlive Fusion Desk, e.g. other extensions' icons). */
export function removeTint(actor) {
    for (const id of actor._fusionTintIds ?? [])
        actor.disconnect(id);
    delete actor._fusionTintIds;
    actor.remove_effect_by_name('fusion-accent-tint');
}

// Blur effect of the launcher, control centre, desktop collections, app folders and blurred windows.
export const SURFACE_BLUR = 'fusion-surface-blur';
const BLUR_EFFECTS = ['fusion-glass-blur', 'fusion-panel-blur', SURFACE_BLUR];

/** Blur what is behind `actor` (kept fresh by keepBlurClean). */
export function addSurfaceBlur(actor, radius, brightness = 1.0) {
    actor.add_effect_with_name(SURFACE_BLUR, new Shell.BlurEffect({mode: Shell.BlurMode.BACKGROUND, radius, brightness}));
    keepBlurClean(actor);
}
const blurred = new Set();
let beforeUpdateId = 0;
let ownFrame = false;

/**
 * GNOME redraws only the part of the screen that changed (a hovered row, a
 * ticking label). A background blur then mixes the surface's own old pixels
 * around that part into the new ones: stale bands and flicker. Whenever a
 * frame is about to be drawn anyway, every visible blurred surface is added
 * whole to it, so the blur always samples what is really behind. The extra
 * frame this schedules is skipped (nothing to draw), so it costs no repaint.
 */
export function keepBlurClean(actor) {
    if (actor._fusionBlurClean)
        return;
    actor._fusionBlurClean = actor.connect('destroy', () => blurred.delete(actor));
    blurred.add(actor);
    if (!beforeUpdateId) {
        beforeUpdateId = global.stage.connect('before-update', () => {
            if (ownFrame) {
                ownFrame = false;
                return;
            }
            for (const a of blurred) {
                if (a.mapped && BLUR_EFFECTS.some(name => a.get_effect(name))) {
                    a.queue_redraw();
                    ownFrame = true;
                }
            }
        });
    }
}

/** Stop the redraw helper of keepBlurClean (when Fusion Desk stops). */
export function stopBlurClean() {
    if (beforeUpdateId)
        global.stage.disconnect(beforeUpdateId);
    beforeUpdateId = 0;
    ownFrame = false;
    for (const a of blurred) {
        a.disconnect(a._fusionBlurClean);
        delete a._fusionBlurClean;
    }
    blurred.clear();
}
