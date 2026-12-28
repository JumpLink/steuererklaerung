/**
 * <BhDrawing> — a widget somebody else paints on, in the size of the real allocation. `chart-surface.ts`
 * paints with Cairo. The phone app has its own version (`app-android/app/platform/drawing.ts`), because
 * Android has no Cairo.
 */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';
import type cairo from 'cairo';
import type { ChartSurface, Rgba, Size } from '@steuererklaerung/charts';

import { chartSurface } from './chart-surface.ts';

/** `foreground` is the text colour of the widget, so it follows light and dark. */
export type Painter = (surface: ChartSurface, size: Size, foreground: Rgba) => void;

export class BhDrawing extends Gtk.DrawingArea {
    static {
        GObject.registerClass({ GTypeName: 'BhDrawing' }, this);
    }

    /** Paints everything anew, after `queue_draw` and whenever the size changes. */
    painter: Painter | null = null;

    constructor() {
        super();
        this.set_draw_func(((_area, cr: cairo.Context, width, height) => {
            const { red: r, green: g, blue: b, alpha: a } = this.get_color();
            this.painter?.(chartSurface(cr), { width, height }, { r, g, b, a });
        }) as Gtk.DrawingAreaDrawFunc);
    }
}
