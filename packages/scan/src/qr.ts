/** Read a QR code. An entry of its own, so that a window which only needs this leaves the text reader out. */

import jsqr from 'jsqr';

import type { Pixels } from './pixels.ts';

type Find = (data: Uint8ClampedArray, width: number, height: number) => { data: string } | null;
/** The function carries itself as `default`; whether the types show that depends on how a build resolves modules. */
const find = (jsqr as unknown as { default: Find }).default;

/** The text of the QR code in the picture, dark on light or the other way round. Null without one. */
export function readQrCode({ data, width, height }: Pixels): string | null {
    return find(data, width, height)?.data || null;
}
