// Readable text on see-through (Blush) glass. The glass is nearly clear, so
// text has to suit whatever is behind it: dark text vanishes over a black
// window, white text over a white page. Each time a glass surface opens, the
// screen behind it is measured once. In light mode a dark backdrop switches
// the surface to white text; and in either mode the veil gets just strong
// enough for the text to be read where the backdrop suits it least.
import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import Mtk from 'gi://Mtk';
import Shell from 'gi://Shell';
import {glassLevel, luminaSeeThrough} from './style.js';
import {setGlassBackdrop} from './glass.js';

// The backdrop is measured at a quarter of its size, in tiles of this many
// pixels (about as fine as the blur leaves it).
const SCALE = 0.25;
const TILE = 12;
// Grey levels that keep a 4.5:1 contrast, with the glass's own shine on top:
// at most this bright under white text, at least this bright under dark text.
const MAX_UNDER_WHITE = 105;
const MIN_UNDER_DARK = 148;
// Grey level of the veils (glass.js, blushVeil).
const DARK_VEIL = 29;
const LIGHT_VEIL = 248;

/** Veil strength (0-1) white text needs over the brightest parts, dark text over the darkest. */
function veilsNeeded(darkest, brightest) {
    return {
        white: Math.max(0, (brightest - MAX_UNDER_WHITE) / Math.max(1, brightest - DARK_VEIL)),
        black: Math.max(0, (MIN_UNDER_DARK - darkest) / Math.max(1, LIGHT_VEIL - darkest)),
    };
}

/** [darkest, brightest] tile of a picture (grey 0-255), a tenth of the tiles left out at each end. */
function brightnessRange(pixbuf) {
    const [w, h, stride, n] = [pixbuf.width, pixbuf.height, pixbuf.rowstride, pixbuf.n_channels];
    const px = pixbuf.get_pixels();
    const tiles = [];
    for (let ty = 0; ty < h; ty += TILE) {
        for (let tx = 0; tx < w; tx += TILE) {
            let sum = 0, count = 0;
            for (let y = ty; y < Math.min(h, ty + TILE); y += 2) {
                for (let x = tx; x < Math.min(w, tx + TILE); x += 2) {
                    const i = y * stride + x * n;
                    sum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
                    count++;
                }
            }
            tiles.push(sum / count);
        }
    }
    tiles.sort((a, b) => a - b);
    const at = q => tiles[Math.round(q * (tiles.length - 1))];
    return [at(0.1), at(0.9)];
}

export class Backdrop {
    /**
     * `shape`: the painted glass surface. `follow`: the actor that holds it
     * and is left out of the measurement. `light`: whether the surface uses
     * the light look. `onTone(dark)`: switches its text; without it only the
     * veil adapts.
     */
    constructor(shape, follow, settings, {light, onTone = null}) {
        this._shape = shape;
        this._follow = follow;
        this._settings = settings;
        this._light = light;
        this._onTone = onTone;
        this._dark = false;
        this._run = 0;
        shape.connectObject('notify::mapped', () => this._queue(), 'destroy', () => {
            this._dark = false; // nothing left to switch back
            this.destroy();
        }, this);
        this._queue();
    }

    /** Measure after the next frame, when the opening surface has its place and size. */
    _queue() {
        if (!this._shape.mapped || this._paintId)
            return;
        this._paintId = global.stage.connect('after-paint', () => {
            global.stage.disconnect(this._paintId);
            this._paintId = 0;
            this._measure().catch(e => console.error('Fusion Desk: measuring behind the glass failed', e));
        });
        global.stage.queue_redraw();
    }

    async _measure() {
        const s = this._settings;
        if (!this._shape?.mapped || !glassLevel(s) || !luminaSeeThrough(s))
            return;
        const run = ++this._run;
        let [x, y] = this._shape.get_transformed_position();
        // Where it ends up: the control centre is still sliding in.
        x -= this._follow.translation_x;
        y -= this._follow.translation_y;
        const [w, h] = this._shape.get_transformed_size();
        const x0 = Math.max(0, Math.round(x)), y0 = Math.max(0, Math.round(y));
        const rect = new Mtk.Rectangle({
            x: x0, y: y0,
            width: Math.round(Math.min(x + w, global.stage.width)) - x0,
            height: Math.round(Math.min(y + h, global.stage.height)) - y0,
        });
        if (rect.width < 16 || rect.height < 16)
            return;
        // Clipped away for this one off-screen picture: only what is behind counts.
        let content;
        this._follow.set_clip(0, 0, 0, 0);
        try {
            content = global.stage.paint_to_content(rect, SCALE, null, Clutter.PaintFlag.NO_CURSORS);
        } finally {
            this._follow.remove_clip();
        }
        const stream = Gio.MemoryOutputStream.new_resizable();
        await Shell.Screenshot.composite_to_stream(content.get_texture(), 0, 0, -1, -1, 1, null, 0, 0, 1, stream);
        stream.close(null);
        const png = Gio.MemoryInputStream.new_from_bytes(stream.steal_as_bytes());
        const [darkest, brightest] = brightnessRange(GdkPixbuf.Pixbuf.new_from_stream(png, null));
        // Closed for good or measured again meanwhile.
        if (!this._shape || run !== this._run)
            return;
        const need = veilsNeeded(darkest, brightest);
        const dark = this._light && !!this._onTone && need.white < need.black;
        if (dark !== this._dark) {
            this._dark = dark;
            this._onTone(dark);
        }
        const light = this._light && !dark;
        setGlassBackdrop(this._shape, {light, veil: light ? need.black : need.white});
    }

    destroy() {
        if (!this._shape)
            return;
        if (this._paintId)
            global.stage.disconnect(this._paintId);
        this._paintId = 0;
        this._shape.disconnectObject(this);
        if (this._dark)
            this._onTone(false);
        this._shape = this._follow = null;
    }
}
