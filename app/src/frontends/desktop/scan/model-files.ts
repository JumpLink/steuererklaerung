/**
 * The three files the scanner computes with. A packaged app carries them in `scan/` beside the bundle
 * (`gjsify.ship.extraFiles`, the Flatpak manifests); a checkout has them in `node_modules`.
 */

import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import type { TextModel } from '@steuererklaerung/scan';

import { _ } from '../../../core/lib/i18n.ts';

const PAPER = 'scanic-ml/dist/doccornernet_lean.bin';
const TESSERACT = 'tesseract.js-core/tesseract-core-simd-lstm.wasm';
const GERMAN = '@tesseract.js-data/deu/4.0.0_best_int/deu.traineddata.gz';

/** Looks upwards from `start`, like `iconsDir`: source and bundle lie at different depths. */
export function modelFile(file: string, start: string): string {
    for (let dir = start; ; dir = dirname(dir)) {
        const found = [join(dir, 'scan', basename(file)), join(dir, 'node_modules', file)].find((path) =>
            existsSync(path),
        );
        if (found) return found;
        if (dirname(dir) === dir) throw new Error(_('The files of the scanner are missing in this installation.'));
    }
}

export const paperWeights = (start: string): Uint8Array => readFileSync(modelFile(PAPER, start));

export const textModel = (start: string): TextModel => ({
    wasm: readFileSync(modelFile(TESSERACT, start)),
    language: gunzipSync(readFileSync(modelFile(GERMAN, start))),
});
