/**
 * Find the paper in a photo, with the small neural net of scanic (https://github.com/marquaye/scanic).
 *
 * scanic is written for the browser: it scales the photo with a canvas and fetches its weights. Here
 * the photo comes in scaled, the weights come from the caller, and a stand-in for the canvas hands
 * over the pixels.
 */

import { scanDocument } from 'scanic';

import { isPage, type Corners, type Point } from './corners.ts';
import { fitWithin, resize, type Pixels } from './pixels.ts';

/** The net looks at 224 pixels per side. More detail only costs time. */
const LONGEST = 1000;
/** Below this the net is not sure that there is a paper at all. */
const SURE_ENOUGH = 0.6;

/** The four canvas calls scanic makes. */
class PixelCanvas {
    #pixels: Pixels | undefined;
    constructor(
        public width: number,
        public height: number,
    ) {}
    getContext(): object {
        return {
            clearRect: () => undefined,
            fillRect: () => undefined,
            putImageData: (pixels: Pixels) => void (this.#pixels = pixels),
            drawImage: (source: PixelCanvas | Pixels) => {
                const pixels = source instanceof PixelCanvas ? source.#pixels : source;
                if (pixels) this.#pixels = resize(pixels, this.width, this.height);
            },
            getImageData: () => this.#pixels,
        };
    }
}

class PlainImageData implements Pixels {
    data: Uint8ClampedArray;
    width: number;
    height: number;
    constructor(first: Uint8ClampedArray | number, second: number, third?: number) {
        const given = typeof first !== 'number';
        this.width = given ? second : first;
        this.height = given ? (third ?? first.length / 4 / second) : second;
        this.data = given ? first : new Uint8ClampedArray(first * second * 4);
    }
}

/** Give scanic what a browser has, for the time of one call and only where it is missing. */
async function withCanvas<T>(work: () => Promise<T>): Promise<T> {
    const globals = globalThis as unknown as Record<string, unknown>;
    const added = Object.entries({ OffscreenCanvas: PixelCanvas, ImageData: PlainImageData }).filter(
        ([name]) => globals[name] === undefined,
    );
    for (const [name, value] of added) globals[name] = value;
    try {
        return await work();
    } finally {
        for (const [name] of added) delete globals[name];
    }
}

/** The corners of the paper, or null when there is none to be sure of. */
export async function findPaper(photo: Pixels, weights: Uint8Array): Promise<Corners | null> {
    const small = fitWithin(photo, LONGEST);
    const image = new PlainImageData(small.data, small.width, small.height) as unknown as ImageData;
    const { success, score, corners } = await withCanvas(() =>
        scanDocument(image, { detector: 'ml', ml: { modelBytes: weights, numThreads: 1 } }),
    );
    if (!success || !corners || (score ?? 0) < SURE_ENOUGH) return null;
    const part = ({ x, y }: Point): Point => ({
        x: Math.min(1, Math.max(0, x / small.width)),
        y: Math.min(1, Math.max(0, y / small.height)),
    });
    const found: Corners = [
        part(corners.topLeft),
        part(corners.topRight),
        part(corners.bottomRight),
        part(corners.bottomLeft),
    ];
    return isPage(found) ? found : null;
}
