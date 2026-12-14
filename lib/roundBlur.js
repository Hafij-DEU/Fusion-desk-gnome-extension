// Rounded background blur for menus. Shell.BlurEffect blurs a whole
// rectangle, so on a menu with round corners the blurred square shows
// outside each corner. Here the blur sits on its own layers below the
// menu, kept inside the rounded shape: a wide band and a tall band (the
// shape minus its corner squares) and a band inset so its corners touch
// each arc at 45 degrees. Together they fill the card up to a sliver at
// each corner and never reach outside it.
import Shell from 'gi://Shell';
import St from 'gi://St';

import {keepBlurClean} from './style.js';

// How far the third band sits in, as a share of the corner radius:
// 1 - 1/sqrt(2), where the arc crosses the diagonal.
const DIAGONAL = 1 - Math.SQRT1_2;

// Pixels the blur stays inside the card's edge (plus its border). Without the
// drop shadow (see-through Blush glass) a layer reaching the edge shows as a
// step on the top edge and a second arc at each corner.
const INSET = 2;

export class RoundBlur {
    /**
     * `shape`: the actor with the rounded background (its border radius and
     * place on screen). `follow`: the actor that shows, hides and fades the
     * menu (its box pointer); the layers go right below it.
     */
    constructor(shape, follow, blur, brightness = 1.0) {
        this._shape = shape;
        this._follow = follow;
        this._blur = blur;
        this._brightness = brightness;
        this._layers = this._newLayers();
        this._attach();
        follow.connectObject('notify::visible', () => this._sync(), 'notify::opacity', () => this._sync(),
            'destroy', () => this.destroy(), this);
        shape.connectObject('destroy', () => this.destroy(), 'notify::mapped', () => this._sync(), this);
        // Menus slide and scale in: follow every frame while one is open.
        this._frameId = global.stage.connect('before-update', () => this._sync());
        this._sync();
    }

    _newLayers() {
        return [0, 1, 2].map(() => {
            const layer = new St.Widget({reactive: false, visible: false});
            this._freshBlur(layer);
            keepBlurClean(layer);
            layer.connect('destroy', () => (layer._fusionGone = true));
            return layer;
        });
    }

    _freshBlur(layer) {
        layer.remove_effect_by_name('fusion-glass-blur');
        layer.add_effect_with_name('fusion-glass-blur',
            new Shell.BlurEffect({mode: Shell.BlurMode.BACKGROUND, radius: this._blur, brightness: this._brightness}));
    }

    /** Layers right below `follow`, in its parent (it may get one later, or move). */
    _attach() {
        const follow = this._follow;
        const parent = follow.get_parent();
        for (const layer of this._layers) {
            if (layer._fusionGone || layer.get_parent() === parent)
                continue;
            layer.get_parent()?.remove_child(layer);
            parent?.insert_child_below(layer, follow);
        }
        // Right below the menu: a menu raised on opening would otherwise
        // leave its blur far down the stack, under other surfaces.
        const [a, b, c] = this._layers;
        if (parent && !(follow.get_previous_sibling() === c && c.get_previous_sibling() === b &&
            b.get_previous_sibling() === a)) {
            for (const layer of this._layers)
                parent.set_child_below_sibling(layer, follow);
        }
    }

    _sync() {
        if (this._layers.some(l => l._fusionGone))
            return;
        this._attach();
        // Shown and faded exactly like the rounded surface itself (its paint
        // opacity includes every parent's fade), whatever holds it.
        const shape = this._shape;
        const fade = shape.mapped ? shape.get_paint_opacity() : 0;
        const show = fade > 0;
        if (!show) {
            for (const layer of this._layers)
                layer.visible = false;
            return;
        }
        const [x0, y0] = this._shape.get_transformed_position();
        const [w0, h0] = this._shape.get_transformed_size();
        if (!w0 || !h0)
            return;
        // Whole pixels inside the card: start rounded up, end rounded down.
        const inset = INSET + this._border();
        const px = Math.ceil(x0 + inset), py = Math.ceil(y0 + inset);
        const w = Math.floor(x0 + w0 - inset) - px, h = Math.floor(y0 + h0 - inset) - py;
        if (w < 1 || h < 1)
            return;
        const r = Math.max(0, Math.ceil(this._radius() - inset));
        const k = Math.ceil(r * DIAGONAL);
        const rects = r > 1 ? [
            [px, py + r, w, h - 2 * r],        // wide band
            [px + r, py, w - 2 * r, h],        // tall band
            [px + k, py + k, w - 2 * k, h - 2 * k], // reaches into the corners
        ] : [[px, py, w, h], null, null];
        this._layers.forEach((layer, i) => {
            const rect = rects[i];
            if (!rect || rect[2] < 1 || rect[3] < 1) {
                layer.visible = false;
                return;
            }
            layer.set_position(rect[0], rect[1]);
            layer.set_size(rect[2], rect[3]);
            layer.opacity = fade;
            layer.visible = true;
        });
    }

    /** Corner radius of the rounded background: the shape's own, else its first styled child's. */
    _radius() {
        for (let a = this._shape, i = 0; a && i < 3; a = a.get_first_child?.(), i++) {
            const r = a.get_theme_node?.().get_border_radius(St.Corner.TOPLEFT) ?? 0;
            if (r > 1)
                return r;
        }
        return 0;
    }

    /** Border width of the rounded background (same search as the radius). */
    _border() {
        for (let a = this._shape, i = 0; a && i < 3; a = a.get_first_child?.(), i++) {
            const node = a.get_theme_node?.();
            if ((node?.get_border_radius(St.Corner.TOPLEFT) ?? 0) > 1)
                return Math.ceil(node.get_border_width(St.Side.TOP));
        }
        return 0;
    }

    destroy() {
        if (!this._layers)
            return;
        if (this._frameId)
            global.stage.disconnect(this._frameId);
        this._frameId = 0;
        this._follow?.disconnectObject(this);
        this._shape?.disconnectObject(this);
        for (const layer of this._layers) {
            if (!layer._fusionGone)
                layer.destroy();
        }
        this._layers = null;
    }
}
