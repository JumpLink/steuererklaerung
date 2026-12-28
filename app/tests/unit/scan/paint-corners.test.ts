/** What the corner editor paints over the photo, recorded instead of drawn. */
import { describe, expect, it } from '@gjsify/unit';
import type { Rgba } from '@steuererklaerung/charts';
import type { Point } from '@steuererklaerung/scan';

import { paintCorners } from '../../../src/frontends/desktop/scan/paint-corners.ts';

const ACCENT: Rgba = { r: 0.2, g: 0.5, b: 0.9, a: 1 };
const PHOTO = { x: 10, y: 20, width: 100, height: 200 };
const PAGE: Point[] = [
    { x: 30, y: 40 },
    { x: 90, y: 50 },
    { x: 90, y: 180 },
    { x: 30, y: 170 },
];

interface Filled {
    points: Point[];
    color: Rgba;
}

function painted(chosen: number | null): { filled: Filled[]; lines: Point[][] } {
    const [filled, lines]: [Filled[], Point[][]] = [[], []];
    paintCorners(
        { fillPolygon: (points, color) => filled.push({ points, color }), strokeLine: (points) => lines.push(points) },
        PHOTO,
        PAGE,
        chosen,
        ACCENT,
    );
    return { filled, lines };
}

/** How often a polygon goes around a point: Cairo and a canvas fill where this is not 0. */
function turnsAround(points: Point[], { x, y }: Point): number {
    let turns = 0;
    points.forEach((from, i) => {
        const to = points[(i + 1) % points.length];
        const side = (to.x - from.x) * (y - from.y) - (x - from.x) * (to.y - from.y);
        if (from.y <= y && to.y > y && side > 0) turns++;
        if (from.y > y && to.y <= y && side < 0) turns--;
    });
    return turns;
}

const widest = ({ points }: Filled): number => Math.max(...points.map(({ x }) => x)) - points[12].x;

export default async () => {
    await describe('scan: the corners over the photo', async () => {
        await it('darkens the photo around the page and leaves the page alone', async () => {
            const [{ points }] = painted(null).filled;
            expect(turnsAround(points, { x: 60, y: 110 })).toBe(0);
            for (const outside of [
                { x: 15, y: 110 },
                { x: 60, y: 30 },
                { x: 100, y: 110 },
                { x: 60, y: 210 },
            ]) {
                expect(turnsAround(points, outside) === 0).toBe(false);
            }
        });

        await it('closes the outline and puts a handle on every corner', async () => {
            const { filled, lines } = painted(null);
            expect(lines).toStrictEqual([[...PAGE, PAGE[0]]]);
            const rings = filled.slice(1).filter(({ color }) => color === ACCENT);
            expect(rings.length).toBe(4);
            rings.forEach(({ points }, i) => {
                const middle = points.reduce((sum, { x }) => sum + x, 0) / points.length;
                expect(Math.abs(middle - PAGE[i].x) < 0.001).toBe(true);
            });
        });

        await it('makes the chosen corner larger', async () => {
            const sizes = (chosen: number | null) =>
                painted(chosen)
                    .filled.filter(({ color }) => color === ACCENT)
                    .map(widest);
            const [plain, second] = [sizes(null), sizes(1)];
            expect(second[1] > plain[1]).toBe(true);
            expect([second[0], second[2], second[3]]).toStrictEqual([plain[0], plain[2], plain[3]]);
        });
    });
};
