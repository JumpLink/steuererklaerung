/** Read a QR code. An entry of its own, so that a window which only needs this leaves the text reader out. */

import jsqr from 'jsqr';

import type { Pixels } from './pixels.ts';

/** The text of the QR code in the picture, dark on light or the other way round. Null without one. */
export function readQrCode({ data, width, height }: Pixels): string | null {
    return jsqr.default(data, width, height)?.data || null;
}
