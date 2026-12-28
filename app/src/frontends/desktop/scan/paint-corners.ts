/** What the corner editor shows over the photo: the cut-off part darkened, the outline, a handle per corner. */

import type { ChartSurface, Rgba } from '@steuererklaerung/charts';
import type { Point } from '@steuererklaerung/scan';

const HANDLE = 10;
const ROUND = 24;
const DARK: Rgba = { r: 0, g: 0, b: 0, a: 0.5 };
const WHITE: Rgba = { r: 1, g: 1, b: 1, a: 1 };

export interface Frame {
    x: number;
    y: number;
    width: number;
    height: number;
}

const circle = ({ x, y }: Point, radius: number): Point[] =>
    Array.from({ length: ROUND }, (_point, i) => {
        const angle = (i / ROUND) * 2 * Math.PI;
        return { x: x + radius * Math.cos(angle), y: y + radius * Math.sin(angle) };
    });

/** `chosen` is the corner the keyboard moves, or null while the editor has no focus. */
export function paintCorners(
    surface: Pick<ChartSurface, 'fillPolygon' | 'strokeLine'>,
    { x, y, width, height }: Frame,
    corners: readonly Point[],
    chosen: number | null,
    accent: Rgba,
): void {
    const [right, bottom] = [x + width, y + height];
    const photo = [
        { x, y },
        { x: right, y },
        { x: right, y: bottom },
        { x, y: bottom },
        { x, y },
    ];
    const outline = [...corners, corners[0]];
    // Once around the photo and back around the page the other way: what lies between the two is filled.
    surface.fillPolygon([...photo, ...[...outline].reverse()], DARK);
    surface.strokeLine(outline, 2, accent);
    corners.forEach((corner, i) => {
        const [radius, ring] = i === chosen ? [HANDLE + 2, 5] : [HANDLE, 3];
        surface.fillPolygon(circle(corner, radius + ring / 2), accent);
        surface.fillPolygon(circle(corner, radius - ring / 2), WHITE);
    });
}
