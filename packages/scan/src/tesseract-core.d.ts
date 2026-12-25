/** The part of the untyped Tesseract build that `read-text.ts` uses. */
declare module 'tesseract.js-core/tesseract-core-simd-lstm.js' {
    interface TessBaseAPI {
        Init(folder: string, language: string, mode: number): number;
        SetImageFile(orientation: number, angle: number): number;
        Recognize(monitor: null): number;
        GetTSVText(page: number): string;
        End(): void;
    }

    interface Engine {
        FS: { writeFile(path: string, data: Uint8Array): void };
        TessBaseAPI: new () => TessBaseAPI;
    }

    interface EngineOptions {
        wasmBinary: Uint8Array;
        print(line: string): void;
        printErr(line: string): void;
    }

    export default function load(options: EngineOptions): Promise<Engine>;
}
