/** Read the text of a page with Tesseract, compiled to WebAssembly. Runs offline, in this process. */

/// <reference path="./tesseract-core.d.ts" />
import TesseractCore from 'tesseract.js-core/tesseract-core-simd-lstm.js';

import type { Pixels } from './pixels.ts';

/** One word, and where it stands in parts of the page (0 to 1). */
export interface Word {
    text: string;
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface PageText {
    text: string;
    words: Word[];
}

export interface TextModel {
    /** `tesseract-core-simd-lstm.wasm` */
    wasm: Uint8Array;
    /** The language data, unpacked. */
    language: Uint8Array;
}

const LANGUAGE = 'deu';
const LSTM_ONLY = 1;
const UPRIGHT = 1;
/** Words Tesseract is less sure of are noise from the edge of the paper. */
const SURE_ENOUGH = 30;
/** The name is fixed in the build of tesseract.js. */
const IMAGE = '/input';

/** The page as a grey PGM file, which needs no encoder. */
function asPgm({ width, height, data }: Pixels): Uint8Array {
    const head = new TextEncoder().encode(`P5\n${width} ${height}\n255\n`);
    const file = new Uint8Array(head.length + width * height);
    file.set(head);
    for (let i = 0, to = head.length; i < data.length; i += 4) {
        file[to++] = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
    }
    return file;
}

/** Tesseract's table: one row per block, paragraph, line and word. Lines keep their order. */
export function parseTable(table: string, page: { width: number; height: number }): PageText {
    const words: Word[] = [];
    const lines: string[][] = [];
    let line = '';
    let block = '';
    for (const row of table.split('\n')) {
        const [level, , blockNo, paragraph, lineNo, , left, top, width, height, sure, ...rest] = row.split('\t');
        const text = rest.join('\t').trim();
        if (level !== '5' || !text || Number(sure) < SURE_ENOUGH) continue;
        const [thisBlock, thisLine] = [blockNo, `${blockNo} ${paragraph} ${lineNo}`];
        if (thisLine !== line) {
            if (block && thisBlock !== block) lines.push([]);
            lines.push([]);
        }
        [block, line] = [thisBlock, thisLine];
        lines.at(-1)!.push(text);
        words.push({
            text,
            x: Number(left) / page.width,
            y: Number(top) / page.height,
            width: Number(width) / page.width,
            height: Number(height) / page.height,
        });
    }
    return { text: lines.map((parts) => parts.join(' ')).join('\n'), words };
}

export async function readText(page: Pixels, { wasm, language }: TextModel): Promise<PageText> {
    const silent = (): void => undefined;
    const engine = await TesseractCore({ wasmBinary: wasm, print: silent, printErr: silent });
    engine.FS.writeFile(`/${LANGUAGE}.traineddata`, language);
    engine.FS.writeFile(IMAGE, asPgm(page));
    const reader = new engine.TessBaseAPI();
    try {
        if (reader.Init('/', LANGUAGE, LSTM_ONLY) !== 0) throw new Error('The language data cannot be used.');
        if (reader.SetImageFile(UPRIGHT, 0) !== 0) throw new Error('The page cannot be read.');
        reader.Recognize(null);
        return parseTable(reader.GetTSVText(0), page);
    } finally {
        reader.End();
    }
}
