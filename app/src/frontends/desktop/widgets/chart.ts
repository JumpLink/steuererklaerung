/**
 * Native chart widget (grouped bars · area+line · sparkline), the GTK counterpart of the web `bh-chart`.
 * `@steuererklaerung/charts` decides what a chart looks like; here is only the surface it paints on, a
 * `Gtk.DrawingArea` with Cairo in the size of the real allocation. The phone app has its own surface
 * (`app-android/app/platform/chart.ts`), because Android has no Cairo.
 *
 * Gridlines and axis labels use the widget's foreground colour (`get_color()`), so they follow light and
 * dark. The colours of the series come from the caller.
 */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';
import type cairo from 'cairo';
import {
    CHART_HEIGHTS,
    paintChart,
    type ChartSpec,
    type ChartSurface,
    type Point,
    type Rgba,
} from '@steuererklaerung/charts';

function cairoSurface(cr: cairo.Context): ChartSurface {
    const use = ({ r, g, b, a }: Rgba): void => cr.setSourceRGBA(r, g, b, a);
    const trace = (points: Point[]): void =>
        points.forEach(({ x, y }, i) => (i === 0 ? cr.moveTo(x, y) : cr.lineTo(x, y)));
    return {
        strokeLine(points, width, color) {
            use(color);
            cr.setLineWidth(width);
            trace(points);
            cr.stroke();
        },
        fillPolygon(points, color) {
            use(color);
            trace(points);
            cr.closePath();
            cr.fill();
        },
        fillRect(x, y, width, height, color) {
            use(color);
            cr.rectangle(x, y, width, height);
            cr.fill();
        },
        fillText(text, centerX, y, size, color) {
            use(color);
            cr.setFontSize(size);
            cr.moveTo(centerX - cr.textExtents(text).width / 2, y);
            cr.showText(text);
        },
    };
}

export class BhChart extends Gtk.DrawingArea {
    private spec?: ChartSpec;

    static {
        GObject.registerClass({ GTypeName: 'BhChart' }, this);
    }

    constructor() {
        super();
        this.set_hexpand(true);
        this.set_content_height(CHART_HEIGHTS.bars);
        this.set_draw_func(this.draw.bind(this) as Gtk.DrawingAreaDrawFunc);
    }

    /** Replace the data + redraw. Also sizes the widget height to suit the chart type. */
    setData(spec: ChartSpec): void {
        this.spec = spec;
        this.set_content_height(CHART_HEIGHTS[spec.type]);
        this.queue_draw();
    }

    private draw(_area: Gtk.DrawingArea, cr: cairo.Context, width: number, height: number): void {
        if (!this.spec) return;
        const { red: r, green: g, blue: b, alpha: a } = this.get_color();
        paintChart(cairoSurface(cr), this.spec, { width, height }, { r, g, b, a });
    }
}
