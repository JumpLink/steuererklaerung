/**
 * A photo with the four corners of the paper on it, to drag into place.
 *
 * A drag may start anywhere and moves the nearest corner by the same distance, so the finger never
 * covers the corner it moves. With the keyboard: Space takes the next corner, the arrow keys move it,
 * with Shift in larger steps.
 */

import Adw from '@girs/adw-1';
import Gdk from '@girs/gdk-4.0';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';
import type { Size } from '@steuererklaerung/charts';
import { moveCorner, WHOLE, type Corners, type Point } from '@steuererklaerung/scan';

import { paintCorners, type Frame } from '../scan/paint-corners.ts';
import Template from './corner-editor.blp?template';
import type { BhDrawing } from './drawing.ts';
// The template makes it.
import './drawing.ts';

/** Room around the photo, so that a corner at its edge can still be taken. The margins in the template. */
const EDGE = 16;
const STEP = 0.002;
const LARGE_STEP = 0.02;

const ARROWS: Record<number, Point> = {
    [Gdk.KEY_Left]: { x: -1, y: 0 },
    [Gdk.KEY_Right]: { x: 1, y: 0 },
    [Gdk.KEY_Up]: { x: 0, y: -1 },
    [Gdk.KEY_Down]: { x: 0, y: 1 },
};

export class BhCornerEditor extends Gtk.Overlay {
    static {
        GObject.registerClass({ GTypeName: 'BhCornerEditor', Template, InternalChildren: ['picture', 'area'] }, this);
    }

    declare private _picture: Gtk.Picture;
    declare private _area: BhDrawing;

    private photo: Gdk.Paintable | null = null;
    /** The size of the drawing area when it was last painted. */
    private painted: Size = { width: 0, height: 0 };
    private corners: Corners = WHOLE;
    private active = 0;
    private grabbed: Point = { x: 0, y: 0 };

    /** Told after every move by the person. */
    onChanged: ((corners: Corners) => void) | null = null;

    constructor() {
        super();
        this._area.painter = (surface, size) => {
            this.painted = size;
            const { red: r, green: g, blue: b } = Adw.StyleManager.get_default().get_accent_color_rgba();
            const chosen = this._area.has_focus ? this.active : null;
            if (this.photo) paintCorners(surface, this.frame(), this.placed(), chosen, { r, g, b, a: 1 });
        };
    }

    showPhoto(photo: Gdk.Paintable, corners: Corners): void {
        this.photo = photo;
        this._picture.set_paintable(photo);
        this.setCorners(corners);
    }

    setCorners(corners: Corners): void {
        this.corners = corners;
        this._area.queue_draw();
    }

    /** Where the photo lies in the drawing area. */
    private frame(): Frame {
        const [width, height] = [this.painted.width - 2 * EDGE, this.painted.height - 2 * EDGE];
        const { photo } = this;
        if (!photo || width <= 0 || height <= 0) return { x: EDGE, y: EDGE, width: 1, height: 1 };
        const [w, h] = [photo.get_intrinsic_width(), photo.get_intrinsic_height()];
        const scale = Math.min(width / w, height / h);
        return {
            x: EDGE + (width - w * scale) / 2,
            y: EDGE + (height - h * scale) / 2,
            width: w * scale,
            height: h * scale,
        };
    }

    private placed(): Point[] {
        const frame = this.frame();
        return this.corners.map(({ x, y }) => ({ x: frame.x + x * frame.width, y: frame.y + y * frame.height }));
    }

    private moveActive(to: Point): void {
        this.setCorners(moveCorner(this.corners, this.active, to));
        this.onChanged?.(this.corners);
    }

    private _onFocus(): void {
        this._area.queue_draw();
    }

    private _onDragBegin(drag: Gtk.GestureDrag, x: number, y: number): void {
        // Claimed, or the dialog takes a downward drag as "close me" on a phone.
        drag.set_state(Gtk.EventSequenceState.CLAIMED);
        this._area.grab_focus();
        const distances = this.placed().map((corner) => Math.hypot(corner.x - x, corner.y - y));
        this.active = distances.indexOf(Math.min(...distances));
        this.grabbed = this.corners[this.active];
        this._area.queue_draw();
    }

    private _onDragUpdate(_drag: Gtk.GestureDrag, dx: number, dy: number): void {
        const { width, height } = this.frame();
        this.moveActive({ x: this.grabbed.x + dx / width, y: this.grabbed.y + dy / height });
    }

    private _onKeyPressed(_keys: Gtk.EventControllerKey, key: number, _code: number, state: Gdk.ModifierType): boolean {
        const arrow = ARROWS[key];
        if (arrow) {
            const step = state & Gdk.ModifierType.SHIFT_MASK ? LARGE_STEP : STEP;
            const { x, y } = this.corners[this.active];
            this.moveActive({ x: x + arrow.x * step, y: y + arrow.y * step });
            return true;
        }
        if (key !== Gdk.KEY_space) return false;
        this.active = (this.active + 1) % 4;
        this._area.queue_draw();
        return true;
    }
}
