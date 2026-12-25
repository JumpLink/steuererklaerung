/**
 * The steps from a photo to a page, on small drawn pictures: straightening, cleaning, rotating, the
 * table Tesseract answers with, and the PDF. Finding the paper and reading text run once for real, on
 * one drawn page, so a changed library shows up here.
 */
import { describe, expect, it } from '@gjsify/unit';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    blank,
    buildPdf,
    clean,
    findPaper,
    fitWithin,
    isPage,
    moveCorner,
    pageSize,
    parseTable,
    readText,
    rotate,
    straighten,
    turnedBy,
    WHOLE,
    type Corners,
    type Pixels,
} from '@steuererklaerung/scan';

import { modelFile, paperWeights, textModel } from '../../../src/frontends/desktop/scan/model-files.ts';

type Paint = (x: number, y: number) => number;

function drawn(width: number, height: number, paint: Paint): Pixels {
    const out = blank(width, height);
    for (let i = 0; i < width * height; i++) {
        out.data.fill(paint(i % width, Math.floor(i / width)), i * 4, i * 4 + 3);
        out.data[i * 4 + 3] = 255;
    }
    return out;
}

const at = ({ width, data }: Pixels, x: number, y: number): number => data[(y * width + x) * 4];
const near = (a: number, b: number, by: number): boolean => Math.abs(a - b) <= by;

/** The letter T, `size` pixels high, out of two bars. */
const letterT =
    (left: number, top: number, size: number): ((x: number, y: number) => boolean) =>
    (x, y) => {
        const bar = size / 7;
        const inBox = x >= left && x < left + size * 0.8 && y >= top && y < top + size;
        return inBox && (y < top + bar || Math.abs(x - left - size * 0.4) < bar / 2);
    };

export default async () => {
    await describe('scan: corners', async () => {
        await it('keeps a corner where the four still enclose a page', async () => {
            const moved = moveCorner(WHOLE, 0, { x: 0.2, y: 0.1 });
            expect(moved[0]).toStrictEqual({ x: 0.2, y: 0.1 });
            expect(moveCorner(moved, 0, { x: 0.9, y: 0.9 })).toStrictEqual(moved);
            expect(moveCorner(WHOLE, 2, { x: 3, y: 3 })).toStrictEqual(WHOLE);
        });

        await it('refuses a tiny or a twisted page', async () => {
            const tiny = WHOLE.map(({ x, y }) => ({ x: x * 0.1, y: y * 0.1 })) as unknown as Corners;
            const [a, b, c, d] = WHOLE;
            expect(isPage(tiny)).toBe(false);
            expect(isPage([a, c, b, d])).toBe(false);
            expect(isPage(WHOLE)).toBe(true);
        });
    });

    await describe('scan: pixels', async () => {
        await it('straightens a slanted page', async () => {
            // Left half of the page dark, right half light, on a black table.
            const corners: Corners = [
                { x: 0.25, y: 0.2 },
                { x: 0.75, y: 0.3 },
                { x: 0.75, y: 0.8 },
                { x: 0.25, y: 0.7 },
            ];
            const photo = drawn(200, 200, (x, y) => {
                const top = 40 + (x - 50) * 0.2;
                if (x < 50 || x >= 150 || y < top || y >= top + 100) return 0;
                return x < 100 ? 100 : 200;
            });
            const page = straighten(photo, corners);
            expect(near(page.width, 101, 2)).toBe(true);
            expect(near(page.height, 100, 2)).toBe(true);
            for (const y of [5, 50, 94]) {
                expect(near(at(page, 10, y), 100, 2)).toBe(true);
                expect(near(at(page, 90, y), 200, 2)).toBe(true);
            }
        });

        await it('rotates clockwise, and four turns give the same picture', async () => {
            const picture = drawn(3, 2, (x, y) => y * 3 + x);
            const turned = rotate(picture, 1);
            expect([turned.width, turned.height]).toStrictEqual([2, 3]);
            expect([at(turned, 1, 0), at(turned, 0, 0), at(turned, 1, 2)]).toStrictEqual([0, 3, 2]);
            expect([...rotate(rotate(picture, 1), 3).data]).toStrictEqual([...picture.data]);
            expect([...rotate(rotate(picture, 2), 2).data]).toStrictEqual([...picture.data]);
            expect(turnedBy(0, -1)).toBe(3);
        });

        await it('scales down only', async () => {
            const picture = drawn(100, 50, () => 80);
            expect(fitWithin(picture, 200)).toBe(picture);
            const small = fitWithin(picture, 20);
            expect([small.width, small.height, at(small, 3, 3)]).toStrictEqual([20, 10, 80]);
        });
    });

    await describe('scan: clean', async () => {
        /** Paper whose light falls from 220 to 110, with a dark bar in it. */
        const shaded = drawn(240, 240, (x, y) => {
            const paper = 220 - (x / 240) * 110;
            return y > 110 && y < 118 ? paper * 0.2 : paper;
        });

        await it('makes shaded paper white and keeps the ink dark', async () => {
            for (const look of ['colour', 'grey', 'black-white'] as const) {
                const page = clean(shaded, look);
                for (const x of [20, 120, 220]) {
                    expect(at(page, x, 40) > 240).toBe(true);
                    expect(at(page, x, 114) < 60).toBe(true);
                }
            }
        });

        await it('leaves a photo alone', async () => {
            expect(clean(shaded, 'photo')).toBe(shaded);
        });
    });

    await describe('scan: text', async () => {
        await it('reads words and lines from the table, without the unsure ones', async () => {
            const row = (line: number, word: number, sure: number, text: string): string =>
                [5, 1, 1, 1, line, word, 10 * word, 20 * line, 30, 10, sure, text].join('\t');
            const table = ['4\t1\t1\t1\t1\t0\t0\t0\t0\t0\t-1\t', row(1, 1, 96, 'SUMME'), row(1, 2, 90, '12,50')];
            table.push(row(2, 1, 12, '~~'), row(2, 2, 88, 'Danke'));
            const { text, words } = parseTable(table.join('\n'), { width: 100, height: 200 });
            expect(text).toBe('SUMME 12,50\nDanke');
            expect(words[1]).toStrictEqual({ text: '12,50', x: 0.2, y: 0.1, width: 0.3, height: 0.05 });
        });
    });

    await describe('scan: pdf', async () => {
        const jpeg = new Uint8Array([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]);

        await it('gives a photographed A4 page the size of A4', async () => {
            expect(pageSize(1000, 1440).height).toBe(841.89);
            expect(pageSize(1440, 1000).width).toBe(841.89);
            const receipt = pageSize(600, 2000);
            expect(near(receipt.width, 216, 1)).toBe(true);
        });

        await it('names every object where it lies', async () => {
            const word = { text: '12,50 €', x: 0.1, y: 0.1, width: 0.2, height: 0.02 };
            const file = buildPdf([
                { jpeg, width: 100, height: 140, words: [word] },
                { jpeg, width: 140, height: 100 },
            ]);
            const text = String.fromCharCode(...file);
            const table = Number(/startxref\n(\d+)/.exec(text)![1]);
            expect(text.startsWith('xref', table)).toBe(true);
            const offsets = [...text.slice(table).matchAll(/(\d{10}) 00000 n/g)].map(([, offset]) => Number(offset));
            expect(offsets.length).toBe(9);
            offsets.forEach((offset, i) => expect(text.startsWith(`${i + 1} 0 obj`, offset)).toBe(true));
            expect(text.includes('/Count 2')).toBe(true);
            expect(text.includes('<31322c3530208020> Tj')).toBe(true);
        });

        await it('needs a page', async () => {
            expect(() => buildPdf([])).toThrow();
        });
    });

    await describe('scan: the real models', async () => {
        const here = dirname(fileURLToPath(import.meta.url));

        await it('finds its files in the checkout', async () => {
            expect(modelFile('scanic-ml/dist/doccornernet_lean.bin', here).includes('node_modules')).toBe(true);
            expect(() => modelFile('scanic-ml/dist/nothing.bin', here)).toThrow();
        });

        await it('finds a sheet on a dark table', async () => {
            const photo = drawn(600, 800, (x, y) => {
                if (x < 120 || x > 480 || y < 140 || y > 660) return 50 + ((x * 7 + y * 13) % 9);
                return x > 170 && x < 430 && y > 200 && y % 40 < 8 ? 60 : 235;
            });
            const corners = await findPaper(photo, paperWeights(here));
            expect(corners !== null).toBe(true);
            const expected = [
                [0.2, 0.175],
                [0.8, 0.175],
                [0.8, 0.825],
                [0.2, 0.825],
            ];
            corners!.forEach(({ x, y }, i) => {
                expect(near(x, expected[i][0], 0.04) && near(y, expected[i][1], 0.04)).toBe(true);
            });
        });

        await it('reads drawn letters', async () => {
            const letters = [0, 1, 2, 3].map((i) => letterT(60 + i * 60, 60, 56));
            const page = drawn(400, 180, (x, y) => (letters.some((inside) => inside(x, y)) ? 0 : 255));
            const { text } = await readText(page, textModel(here));
            expect(text.replace(/\s/g, '').toUpperCase()).toBe('TTTT');
        });
    });
};
