/**
 * The scan worker: everything that takes longer than a frame. Finding the paper, straightening it and
 * reading its text take up to a few seconds per page, and all of it happens on this device.
 *
 * Unlike the read worker it does not import `i18n-init.ts`: on Node a worker shares its GObject types
 * with the window, and that module registers one a second time. So errors leave here in English, and
 * the window translates them (`ScanDraft`).
 *
 * The built file is `scanner.worker.<ext>` beside the app bundle, like the read worker's.
 */

import * as Comlink from 'comlink';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { findPaper, makePage, readText, type PageEdit, type Pixels } from '@steuererklaerung/scan';

import { _ } from '../../../core/lib/i18n.ts';
import { guard } from '../worker/reply.ts';
import { paperWeights, textModel } from './model-files.ts';
import { decode, encode } from './pictures.ts';
import type { ScanApi } from './protocol.ts';

/** 300 dots per inch on an A4 page need no more, and Tesseract reads best around that. */
const PAGE = 2480;
/** The paper seldom fills the photo, so the photo keeps some more. */
const PHOTO = 3600;
const SCREEN = 1400;

interface Photo {
    file: Uint8Array;
    small: Pixels;
}

const HERE = dirname(fileURLToPath(import.meta.url));
const photos = new Map<string, Photo>();

function photoOf(id: string): Photo {
    const photo = photos.get(id);
    if (!photo) throw new Error(_('The photo is no longer open. Add it again.'));
    return photo;
}

const api: ScanApi = {
    open: (id, source) =>
        guard(async () => {
            const file = typeof source === 'string' ? readFileSync(source) : source;
            const small = decode(file, SCREEN);
            photos.set(id, { file, small });
            return { photo: encode(small), corners: await findPaper(small, paperWeights(HERE)) };
        }),
    preview: (id, edit: PageEdit) => guard(async () => encode(makePage(photoOf(id).small, edit, SCREEN))),
    finish: (id, edit: PageEdit) =>
        guard(async () => {
            const page = makePage(decode(photoOf(id).file, PHOTO), edit, PAGE);
            return { ...encode(page), ...(await readText(page, textModel(HERE))) };
        }),
    close: async (id) => void photos.delete(id),
};

Comlink.expose(api);
