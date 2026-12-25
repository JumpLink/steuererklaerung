/** The four corners of a paper in a photo, and the page they enclose. */

import { blank, type Pixels } from './pixels.ts';

export interface Point {
    x: number;
    y: number;
}

/** Clockwise from the top left, in parts of the picture (0 to 1), so they fit every size of it. */
export type Corners = readonly [Point, Point, Point, Point];

/** The whole picture. */
export const WHOLE: Corners = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
];

export const isWhole = (corners: Corners): boolean =>
    corners.every(({ x, y }, i) => x === WHOLE[i].x && y === WHOLE[i].y);

/** Below this part of the picture something else was found, not the receipt somebody photographed. */
const SMALLEST_AREA = 0.03;

function cross(a: Point, b: Point, c: Point): number {
    return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
}

function areaOf(corners: Corners): number {
    const sum = corners.reduce((total, a, i) => {
        const b = corners[(i + 1) % 4];
        return total + a.x * b.y - b.x * a.y;
    }, 0);
    return sum / 2;
}

/** Whether the corners enclose a page: in order, without a dent and not tiny. */
export function isPage(corners: Corners): boolean {
    const convex = corners.every((a, i) => cross(a, corners[(i + 1) % 4], corners[(i + 2) % 4]) > 0);
    return convex && areaOf(corners) >= SMALLEST_AREA;
}

/** Move one corner, but only as far as the four still enclose a page. */
export function moveCorner(corners: Corners, index: number, to: Point): Corners {
    const inside = { x: Math.min(1, Math.max(0, to.x)), y: Math.min(1, Math.max(0, to.y)) };
    const moved = corners.map((corner, i) => (i === index ? inside : corner)) as unknown as Corners;
    return isPage(moved) ? moved : corners;
}

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * The eight numbers of the perspective that maps the rectangle `width` × `height` onto the corners.
 * Closed form for a rectangle as the source (Heckbert, "Fundamentals of Texture Mapping", 1989).
 */
function perspective([a, b, c, d]: Corners, width: number, height: number): number[] {
    const [dx1, dx2, sx] = [b.x - c.x, d.x - c.x, a.x - b.x + c.x - d.x];
    const [dy1, dy2, sy] = [b.y - c.y, d.y - c.y, a.y - b.y + c.y - d.y];
    const det = dx1 * dy2 - dx2 * dy1;
    const g = (sx * dy2 - dx2 * sy) / det;
    const h = (dx1 * sy - sx * dy1) / det;
    return [
        (b.x - a.x + g * b.x) / width,
        (d.x - a.x + h * d.x) / height,
        a.x,
        (b.y - a.y + g * b.y) / width,
        (d.y - a.y + h * d.y) / height,
        a.y,
        g / width,
        h / height,
    ];
}

/** Cut the page out of the photo and straighten it. It keeps the size it has in the photo. */
export function straighten(photo: Pixels, corners: Corners): Pixels {
    const placed = corners.map(({ x, y }) => ({
        x: x * (photo.width - 1),
        y: y * (photo.height - 1),
    })) as unknown as Corners;
    const [a, b, c, d] = placed;
    const width = Math.max(1, Math.round(Math.max(distance(a, b), distance(d, c))));
    const height = Math.max(1, Math.round(Math.max(distance(a, d), distance(b, c))));
    const [m0, m1, m2, m3, m4, m5, m6, m7] = perspective(placed, width, height);
    const page = blank(width, height);
    const from = photo.data;
    const row = photo.width * 4;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            // The middle of the pixel, so a page cut out of itself stays the same.
            const [px, py] = [x + 0.5, y + 0.5];
            const w = m6 * px + m7 * py + 1;
            const sx = Math.min(photo.width - 1, Math.max(0, (m0 * px + m1 * py + m2) / w));
            const sy = Math.min(photo.height - 1, Math.max(0, (m3 * px + m4 * py + m5) / w));
            const [left, top] = [Math.min(photo.width - 2, Math.floor(sx)), Math.min(photo.height - 2, Math.floor(sy))];
            const [fx, fy] = [sx - left, sy - top];
            const at = top * row + left * 4;
            const to = (y * width + x) * 4;
            for (let i = 0; i < 3; i++) {
                const upper = from[at + i] * (1 - fx) + from[at + 4 + i] * fx;
                const lower = from[at + row + i] * (1 - fx) + from[at + row + 4 + i] * fx;
                page.data[to + i] = upper * (1 - fy) + lower * fy;
            }
            page.data[to + 3] = 255;
        }
    }
    return page;
}
