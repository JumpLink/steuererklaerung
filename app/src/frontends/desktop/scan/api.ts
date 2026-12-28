/**
 * The steps from a photo to a page, as the window asks for them. They run in a worker; what the platform
 * does itself (pictures, the files it computes with) comes in from there.
 */

import { findPaper, makePage, readText, type Pixels, type TextModel } from '@steuererklaerung/scan';

import { _ } from '../../../core/lib/i18n.ts';
import { guard } from '../worker/reply.ts';
import type { Picture, ScanApi } from './protocol.ts';

/** 300 dots per inch on an A4 page need no more, and Tesseract reads best around that. */
const PAGE = 2480;
const SCREEN = 1400;

export interface ScanTools {
    /** Upright, and with no side longer than `longest`. */
    decode(file: Uint8Array, longest: number): Pixels;
    encode(pixels: Pixels): Picture;
    paperWeights(): Uint8Array;
    textModel(): TextModel;
    /** The longest side of a photo that is worked on. The paper seldom fills it, so it is more than a page needs. */
    photoSize: number;
}

interface Photo {
    file: Uint8Array;
    small: Pixels;
}

export function createScanApi({ decode, encode, paperWeights, textModel, photoSize }: ScanTools): ScanApi {
    const photos = new Map<string, Photo>();

    const photoOf = (id: string): Photo => {
        const photo = photos.get(id);
        if (!photo) throw new Error(_('The photo is no longer open. Add it again.'));
        return photo;
    };

    return {
        open: (id, file) =>
            guard(async () => {
                const small = decode(file, SCREEN);
                photos.set(id, { file, small });
                return { photo: encode(small), corners: await findPaper(small, paperWeights()) };
            }),
        preview: (id, edit) => guard(async () => encode(makePage(photoOf(id).small, edit, SCREEN))),
        finish: (id, edit) =>
            guard(async () => {
                const page = makePage(decode(photoOf(id).file, photoSize), edit, PAGE);
                return { ...encode(page), ...(await readText(page, textModel())) };
            }),
        close: async (id) => void photos.delete(id),
    };
}
