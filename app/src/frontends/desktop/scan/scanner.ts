/**
 * The scan worker: everything that takes longer than a frame. Finding the paper, straightening it and
 * reading its text take up to a few seconds per page, and all of it happens on this device (`api.ts`).
 *
 * Unlike the read worker it does not import `i18n-init.ts`: on Node a worker shares its GObject types
 * with the window, and that module registers one a second time. So errors leave here in English, and
 * the window translates them (`ScanDraft`).
 *
 * The built file is `scanner.worker.<ext>` beside the app bundle, like the read worker's.
 */

import * as Comlink from 'comlink';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createScanApi } from './api.ts';
import { paperWeights, textModel } from './model-files.ts';
import { decode, encode } from './pictures.ts';

const HERE = dirname(fileURLToPath(import.meta.url));

Comlink.expose(
    createScanApi({
        decode,
        encode,
        paperWeights: () => paperWeights(HERE),
        textModel: () => textModel(HERE),
        photoSize: 3600,
    }),
);
