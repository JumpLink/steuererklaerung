/**
 * A photo with the four corners of the paper on it, to drag into place.
 *
 * A drag may start anywhere and moves the nearest corner by the same distance, so the finger never
 * covers the corner it moves. With the keyboard: Space takes the next corner, the arrow keys move it,
 * with Shift in larger steps.
 */

import Adw from '@girs/adw-1';
import Gdk from '@girs/gdk-4.0';
import type cairo from 'cairo';
import Gtk from '@girs/gtk-4.0';
import { moveCorner, WHOLE, type Corners, type Point } from '@steuererklaerung/scan';

import { _ } from '../i18n.ts';

/** Room around the photo, so that a corner at its edge can still be taken. */
const EDGE = 16;
const HANDLE = 10;
const STEP = 0.002;
const LARGE_STEP = 0.02;

const ARROWS: Record<number, Point> = {
    [Gdk.KEY_Left]: { x: -1, y: 0 },
    [Gdk.KEY_Right]: { x: 1, y: 0 },
    [Gdk.KEY_Up]: { x: 0, y: -1 },
    [Gdk.KEY_Down]: { x: 0, y: 1 },
};

interface Frame {
    x: number;
    y: number;
    width: number;
    height: number;
}

export class CornerEditor {
    readonly widget = new Gtk.Overlay({ vexpand: true, hexpand: true });
    private readonly picture = new Gtk.Picture({
        contentFit: Gtk.ContentFit.CONTAIN,
        canShrink: true,
        marginTop: EDGE,
        marginBottom: EDGE,
        marginStart: EDGE,
        marginEnd: EDGE,
    });
    private readonly area = new Gtk.DrawingArea({
        focusable: true,
        tooltipText: _('Drag the corners onto the corners of the paper'),
    });
    private corners: Corners = WHOLE;
    private active = 0;
    private grabbed: Point = { x: 0, y: 0 };

    /** Told after every move by the person. */
    onChanged: ((corners: Corners) => void) | null = null;

    constructor() {
        this.widget.set_child(this.picture);
        this.widget.add_overlay(this.area);
        this.area.set_draw_func((_area, cr) => this.draw(cr as cairo.Context));
        this.addDrag();
        this.addKeys();
        this.area.connect('notify::has-focus', () => this.area.queue_draw());
    }

    show(photo: Gdk.Paintable, corners: Corners): void {
        this.picture.set_paintable(photo);
        this.setCorners(corners);
    }

    setCorners(corners: Corners): void {
        this.corners = corners;
        this.area.queue_draw();
    }

    /** Where the photo lies in the drawing area. */
    private frame(): Frame {
        const [width, height] = [this.area.get_width() - 2 * EDGE, this.area.get_height() - 2 * EDGE];
        const photo = this.picture.get_paintable();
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

    private move(to: Point): void {
        this.setCorners(moveCorner(this.corners, this.active, to));
        this.onChanged?.(this.corners);
    }

    private addDrag(): void {
        const drag = new Gtk.GestureDrag();
        drag.connect('drag-begin', (_drag, x, y) => {
            // Claimed, or the dialog takes a downward drag as "close me" on a phone.
            drag.set_state(Gtk.EventSequenceState.CLAIMED);
            this.area.grab_focus();
            const distances = this.placed().map((corner) => Math.hypot(corner.x - x, corner.y - y));
            this.active = distances.indexOf(Math.min(...distances));
            this.grabbed = this.corners[this.active];
            this.area.queue_draw();
        });
        drag.connect('drag-update', (_drag, dx, dy) => {
            const { width, height } = this.frame();
            this.move({ x: this.grabbed.x + dx / width, y: this.grabbed.y + dy / height });
        });
        this.area.add_controller(drag);
    }

    private addKeys(): void {
        const keys = new Gtk.EventControllerKey();
        keys.connect('key-pressed', (_keys, key, _code, state) => {
            const arrow = ARROWS[key];
            if (arrow) {
                const step = state & Gdk.ModifierType.SHIFT_MASK ? LARGE_STEP : STEP;
                const { x, y } = this.corners[this.active];
                this.move({ x: x + arrow.x * step, y: y + arrow.y * step });
                return true;
            }
            if (key !== Gdk.KEY_space) return false;
            this.active = (this.active + 1) % 4;
            this.area.queue_draw();
            return true;
        });
        this.area.add_controller(keys);
    }

    private draw(cr: cairo.Context): void {
        const placed = this.placed();
        const frame = this.frame();
        const accent = Adw.StyleManager.get_default().get_accent_color_rgba();
        const outline = (): void => {
            placed.forEach(({ x, y }, i) => (i === 0 ? cr.moveTo(x, y) : cr.lineTo(x, y)));
            cr.closePath();
        };
        // Darken what is cut off: the photo minus the page, by the even-odd rule.
        cr.setFillRule(1);
        cr.rectangle(frame.x, frame.y, frame.width, frame.height);
        outline();
        cr.setSourceRGBA(0, 0, 0, 0.5);
        cr.fill();
        outline();
        cr.setSourceRGBA(accent.red, accent.green, accent.blue, 1);
        cr.setLineWidth(2);
        cr.stroke();
        placed.forEach(({ x, y }, i) => {
            const chosen = i === this.active && this.area.has_focus;
            cr.arc(x, y, chosen ? HANDLE + 2 : HANDLE, 0, 2 * Math.PI);
            cr.setSourceRGBA(1, 1, 1, 1);
            cr.fillPreserve();
            cr.setSourceRGBA(accent.red, accent.green, accent.blue, 1);
            cr.setLineWidth(chosen ? 5 : 3);
            cr.stroke();
        });
    }
}
