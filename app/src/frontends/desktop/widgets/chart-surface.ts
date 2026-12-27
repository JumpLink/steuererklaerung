/** What a chart paints on: the Cairo context of a `Gtk.DrawingArea`. */
import type cairo from 'cairo';
import type { ChartSurface, Point, Rgba } from '@steuererklaerung/charts';

export function chartSurface(cr: cairo.Context): ChartSurface {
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
