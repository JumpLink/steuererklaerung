/** Pictures as plain RGBA pixels, and the steps that only move them around. */

export interface Pixels {
    width: number;
    height: number;
    /** RGBA, four bytes per pixel, rows without padding. */
    data: Uint8ClampedArray;
}

export function blank(width: number, height: number): Pixels {
    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

/** Scale to an exact size; every target pixel is the average of the pixels it covers. */
export function resize(source: Pixels, width: number, height: number): Pixels {
    if (width === source.width && height === source.height) return source;
    const out = blank(width, height);
    const [scaleX, scaleY] = [source.width / width, source.height / height];
    // A few samples per pixel are enough, and keep a large photo quick.
    const [stepX, stepY] = [Math.max(1, Math.floor(scaleX / 4)), Math.max(1, Math.floor(scaleY / 4))];
    for (let y = 0; y < height; y++) {
        const top = Math.floor(y * scaleY);
        const bottom = Math.max(top + 1, Math.floor((y + 1) * scaleY));
        for (let x = 0; x < width; x++) {
            const left = Math.floor(x * scaleX);
            const right = Math.max(left + 1, Math.floor((x + 1) * scaleX));
            let [r, g, b, n] = [0, 0, 0, 0];
            for (let j = top; j < bottom; j += stepY) {
                for (let i = left; i < right; i += stepX) {
                    const at = (j * source.width + i) * 4;
                    r += source.data[at];
                    g += source.data[at + 1];
                    b += source.data[at + 2];
                    n++;
                }
            }
            const to = (y * width + x) * 4;
            out.data[to] = r / n;
            out.data[to + 1] = g / n;
            out.data[to + 2] = b / n;
            out.data[to + 3] = 255;
        }
    }
    return out;
}

/** Scale down so that no side is longer than `longest`. A smaller picture stays as it is. */
export function fitWithin(source: Pixels, longest: number): Pixels {
    const factor = longest / Math.max(source.width, source.height);
    if (factor >= 1) return source;
    return resize(source, Math.round(source.width * factor), Math.round(source.height * factor));
}

/** Clockwise, in quarter turns. */
export type Turn = 0 | 1 | 2 | 3;

export function turnedBy(turn: Turn, quarters: number): Turn {
    return ((((turn + quarters) % 4) + 4) % 4) as Turn;
}

export function rotate(source: Pixels, turn: Turn): Pixels {
    if (turn === 0) return source;
    const { width, height } = source;
    const out = turn === 2 ? blank(width, height) : blank(height, width);
    const from = new Uint32Array(source.data.buffer, source.data.byteOffset, width * height);
    const to = new Uint32Array(out.data.buffer);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const pixel = from[y * width + x];
            if (turn === 1) to[x * height + (height - 1 - y)] = pixel;
            else if (turn === 2) to[(height - 1 - y) * width + (width - 1 - x)] = pixel;
            else to[(width - 1 - x) * height + y] = pixel;
        }
    }
    return out;
}
