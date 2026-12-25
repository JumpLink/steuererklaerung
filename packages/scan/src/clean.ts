/** Make a photographed page look like a scanned one: white paper, no shadows, dark text. */

import { blank, type Pixels } from './pixels.ts';

/** `photo` leaves the colours alone. The others make the paper white first. */
export const LOOKS = ['colour', 'grey', 'black-white', 'photo'] as const;
export type Look = (typeof LOOKS)[number];

/** Cells per side of the map of the paper's brightness. */
const CELLS = 24;
/** The part of the pixels of a cell that are darker than the paper there. */
const PAPER_AT = 0.85;
/** Corrected brightness from which on something counts as paper, and up to which as ink. */
const WHITE_FROM = 0.92;
const BLACK_TO = 0.18;
const INK_BELOW = 0.68;

/** How bright the paper is in each cell, per channel. */
function paperMap({ width, height, data }: Pixels): Float32Array {
    const map = new Float32Array(CELLS * CELLS * 3);
    const counts = new Uint32Array(256);
    const step = Math.max(1, Math.floor(Math.max(width, height) / 1200));
    for (let cy = 0; cy < CELLS; cy++) {
        for (let cx = 0; cx < CELLS; cx++) {
            const [left, right] = [Math.floor((cx * width) / CELLS), Math.floor(((cx + 1) * width) / CELLS)];
            const [top, bottom] = [Math.floor((cy * height) / CELLS), Math.floor(((cy + 1) * height) / CELLS)];
            for (let channel = 0; channel < 3; channel++) {
                counts.fill(0);
                let total = 0;
                for (let y = top; y < bottom; y += step) {
                    for (let x = left; x < right; x += step) {
                        counts[data[(y * width + x) * 4 + channel]]++;
                        total++;
                    }
                }
                let level = 0;
                for (let seen = counts[0]; level < 255 && seen < total * PAPER_AT; ) seen += counts[++level];
                map[(cy * CELLS + cx) * 3 + channel] = Math.max(1, level);
            }
        }
    }
    return smooth(widen(map));
}

type Merge = (values: number[]) => number;

function overNeighbours(map: Float32Array, merge: Merge): Float32Array {
    const out = new Float32Array(map.length);
    for (let y = 0; y < CELLS; y++) {
        for (let x = 0; x < CELLS; x++) {
            for (let channel = 0; channel < 3; channel++) {
                const around: number[] = [];
                for (let j = Math.max(0, y - 1); j <= Math.min(CELLS - 1, y + 1); j++) {
                    for (let i = Math.max(0, x - 1); i <= Math.min(CELLS - 1, x + 1); i++) {
                        around.push(map[(j * CELLS + i) * 3 + channel]);
                    }
                }
                out[(y * CELLS + x) * 3 + channel] = merge(around);
            }
        }
    }
    return out;
}

/** A cell full of ink takes the paper of its neighbours; a logo must not turn white. */
const widen = (map: Float32Array): Float32Array => {
    const largest: Merge = (values) => Math.max(...values);
    return overNeighbours(overNeighbours(map, largest), largest);
};

const smooth = (map: Float32Array): Float32Array =>
    overNeighbours(map, (values) => values.reduce((sum, value) => sum + value, 0) / values.length);

/** Between the middles of two cells the brightness changes evenly. */
function blend(size: number): { cell: Uint8Array; part: Float32Array } {
    const [cell, part] = [new Uint8Array(size), new Float32Array(size)];
    for (let i = 0; i < size; i++) {
        const at = Math.min(CELLS - 1, Math.max(0, ((i + 0.5) * CELLS) / size - 0.5));
        cell[i] = Math.min(CELLS - 2, Math.floor(at));
        part[i] = at - cell[i];
    }
    return { cell, part };
}

const stretch = (value: number): number => (value - BLACK_TO) / (WHITE_FROM - BLACK_TO);

export function clean(page: Pixels, look: Look): Pixels {
    if (look === 'photo') return page;
    const { width, height, data } = page;
    const map = paperMap(page);
    const [across, down] = [blend(width), blend(height)];
    const out = blank(width, height);
    const channels = [0, 0, 0];
    for (let y = 0; y < height; y++) {
        const upper = down.cell[y] * CELLS;
        const fy = down.part[y];
        for (let x = 0; x < width; x++) {
            const at = (y * width + x) * 4;
            const cell = (upper + across.cell[x]) * 3;
            const fx = across.part[x];
            for (let i = 0; i < 3; i++) {
                const above = map[cell + i] * (1 - fx) + map[cell + 3 + i] * fx;
                const below = map[cell + CELLS * 3 + i] * (1 - fx) + map[cell + CELLS * 3 + 3 + i] * fx;
                channels[i] = data[at + i] / (above * (1 - fy) + below * fy);
            }
            if (look !== 'colour') {
                const grey = channels[0] * 0.299 + channels[1] * 0.587 + channels[2] * 0.114;
                channels.fill(look === 'grey' ? grey : grey < INK_BELOW ? 0 : 1);
            }
            for (let i = 0; i < 3; i++) out.data[at + i] = stretch(channels[i]) * 255;
            out.data[at + 3] = 255;
        }
    }
    return out;
}
