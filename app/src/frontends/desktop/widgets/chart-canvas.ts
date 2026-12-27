/** `paintChart` on a Canvas 2D context, for the platforms that have no Cairo (a browser, a phone). */
import type { ChartSurface, Point, Rgba } from '@steuererklaerung/charts';

/** The members used of a context: a browser has them all, gjsify's one on Android this part. */
export type ChartContext = Pick<
    CanvasRenderingContext2D,
    'beginPath' | 'moveTo' | 'lineTo' | 'closePath' | 'stroke' | 'fill' | 'fillRect' | 'lineWidth' | 'font' | 'fillText'
> & { strokeStyle: unknown; fillStyle: unknown; textAlign: string };

const css = ({ r, g, b, a }: Rgba): string =>
    `rgba(${[r, g, b].map((part) => Math.round(part * 255)).join(', ')}, ${a})`;

export function canvasSurface(ctx: ChartContext): ChartSurface {
    const trace = (points: Point[]): void => {
        ctx.beginPath();
        points.forEach(({ x, y }, i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    };
    return {
        strokeLine(points, width, color) {
            ctx.strokeStyle = css(color);
            ctx.lineWidth = width;
            trace(points);
            ctx.stroke();
        },
        fillPolygon(points, color) {
            ctx.fillStyle = css(color);
            trace(points);
            ctx.closePath();
            ctx.fill();
        },
        fillRect(x, y, width, height, color) {
            ctx.fillStyle = css(color);
            ctx.fillRect(x, y, width, height);
        },
        fillText(text, centerX, y, size, color) {
            ctx.fillStyle = css(color);
            ctx.font = `${size}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.fillText(text, centerX, y);
        },
    };
}
