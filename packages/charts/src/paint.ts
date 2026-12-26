/**
 * Paints a chart on any 2D surface. The desktop's Cairo and the phone's canvas each bring a
 * {@link ChartSurface}, so a chart looks the same on both and is drawn in one place.
 */
import { groupedBarChart, plotPoints, type Point, type Size } from './geometry.ts';

export interface BarsSpec {
    type: 'bars';
    labels: string[];
    series: { values: number[]; color: string }[];
}
export interface AreaSpec {
    type: 'area';
    values: number[];
    color: string;
}
export interface SparklineSpec {
    type: 'sparkline';
    values: number[];
    color: string;
}
export type ChartSpec = BarsSpec | AreaSpec | SparklineSpec;

/** Colour components from 0 to 1. */
export interface Rgba {
    r: number;
    g: number;
    b: number;
    a: number;
}

export interface ChartSurface {
    strokeLine(points: Point[], width: number, color: Rgba): void;
    fillPolygon(points: Point[], color: Rgba): void;
    fillRect(x: number, y: number, width: number, height: number, color: Rgba): void;
    /** One line of text around `centerX`; `y` is its baseline. */
    fillText(text: string, centerX: number, y: number, size: number, color: Rgba): void;
}

/** Default drawing heights per chart type (px); the width is always the whole allocation. */
export const CHART_HEIGHTS: Record<ChartSpec['type'], number> = { bars: 190, area: 150, sparkline: 34 };

const ACCENT_BLUE = { r: 0.208, g: 0.518, b: 0.894 };

/** `#rrggbb` or `#rgb`; anything else is the Adwaita accent blue. */
export function hexColor(hex: string, a = 1): Rgba {
    let h = hex.trim().replace(/^#/, '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const n = Number.parseInt(h, 16);
    if (h.length !== 6 || Number.isNaN(n)) return { ...ACCENT_BLUE, a };
    return { r: ((n >> 16) & 0xff) / 255, g: ((n >> 8) & 0xff) / 255, b: (n & 0xff) / 255, a };
}

function paintBars(surface: ChartSurface, spec: BarsSpec, size: Size, foreground: Rgba): void {
    const layout = groupedBarChart(
        spec.labels,
        spec.series.map((s) => s.values),
        size,
        { maxBarWidth: 16, gridLines: 3 },
    );
    layout.gridLines.forEach(({ y }, i) => {
        const line = [
            { x: 0, y: y + 0.5 },
            { x: size.width, y: y + 0.5 },
        ];
        surface.strokeLine(line, 1, { ...foreground, a: i === 0 ? 0.15 : 0.07 });
    });
    for (const bar of layout.bars) {
        surface.fillRect(bar.x, bar.y, bar.width, bar.height, hexColor(spec.series[bar.series]?.color ?? '#3584e4'));
    }
    for (const label of layout.labels) surface.fillText(label.text, label.x, label.y, 11, { ...foreground, a: 0.5 });
}

function paintLine(surface: ChartSurface, spec: AreaSpec | SparklineSpec, size: Size): void {
    const area = spec.type === 'area';
    const inset = area ? { top: 10, bottom: 8, left: 2, right: 2 } : { top: 3, bottom: 3, left: 2, right: 2 };
    const points = plotPoints(spec.values, size, { inset });
    if (points.length === 0) return;
    if (area) {
        const floor = [
            { x: points[points.length - 1].x, y: size.height },
            { x: points[0].x, y: size.height },
        ];
        surface.fillPolygon([...points, ...floor], hexColor(spec.color, 0.14));
    }
    surface.strokeLine(points, area ? 2.5 : 2, hexColor(spec.color, area ? 1 : 0.9));
}

/** `foreground` is the text colour of the theme; grid lines and labels are shades of it. */
export function paintChart(surface: ChartSurface, spec: ChartSpec, size: Size, foreground: Rgba): void {
    if (size.width <= 0 || size.height <= 0) return;
    if (spec.type === 'bars') paintBars(surface, spec, size, foreground);
    else paintLine(surface, spec, size);
}
