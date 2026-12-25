/**
 * The scan worker: finds the paper, straightens and cleans it, puts the pages into a PDF. The same steps
 * as the desktop's worker, from the same package. It does not read the text: every receipt from here goes
 * to Paperless, which does that itself.
 *
 * Errors leave here in English and are translated in the window (`ScanWorker`), as on the desktop.
 */
import { findPaper } from '../../../packages/scan/src/find-paper.ts';
import { makePage, type PageEdit } from '../../../packages/scan/src/page.ts';
import { buildPdf } from '../../../packages/scan/src/pdf.ts';
import type { Pixels } from '../../../packages/scan/src/pixels.ts';
import { decode, encode } from './bitmap.ts';
import { newFile, readFile, writeFile } from './files.ts';
import type { Answer, Request, ScanApi } from './protocol.ts';

declare const com: any;
declare const java: any;

/** 300 dots per inch on an A4 page. */
const PAGE = 2480;
/** The paper seldom fills the photo. More than this does not fit into the memory of an old phone. */
const PHOTO = 3000;
const SCREEN = 1400;

const photos = new Map<string, { path: string; small: Pixels }>();

function photoOf(id: string): { path: string; small: Pixels } {
    const photo = photos.get(id);
    if (!photo) throw new Error('The photo is no longer open. Add it again.');
    return photo;
}

let weights: Uint8Array | undefined;
/** `vite.config.ts` puts the file into the app's assets, which NativeScript unpacks at the first start. */
function paperWeights(): Uint8Array {
    const app = com.tns.NativeScriptApplication.getInstance().getFilesDir();
    weights ??= readFile(new java.io.File(app, 'app/assets/doccornernet_lean.bin').getAbsolutePath());
    return weights;
}

const api: ScanApi = {
    async open(id, path) {
        const small = decode(path, SCREEN);
        photos.set(id, { path, small });
        return { photo: encode(small, 'photo'), corners: await findPaper(small, paperWeights()) };
    },
    preview: async (id, edit: PageEdit) => encode(makePage(photoOf(id).small, edit, SCREEN), 'preview'),
    async finish(pages) {
        const done = pages.map(({ id, edit }) => {
            const { path, width, height } = encode(makePage(decode(photoOf(id).path, PHOTO), edit, PAGE), 'page');
            return { jpeg: readFile(path), width, height };
        });
        const file = newFile('scan', 'pdf').getAbsolutePath();
        writeFile(file, buildPdf(done));
        return file;
    },
};

const scope = globalThis as unknown as { onmessage: unknown; postMessage(answer: Answer): void };
scope.onmessage = async ({ data: { call, method, args } }: { data: Request }) => {
    try {
        const run = api[method] as (...args: unknown[]) => Promise<unknown>;
        scope.postMessage({ call, value: await run(...args) });
    } catch (error) {
        scope.postMessage({ call, error: error instanceof Error ? error.message : String(error) });
    }
};
