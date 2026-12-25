/** The window's side of the scan worker: ask for something, await the answer. */
import { _ } from '../../../app/src/core/lib/i18n.ts';
import type { Answer, ScanApi } from './protocol.ts';
import workerUrl from './scan.worker.ts?worker&url';

interface Waiting {
    resolve(value: never): void;
    reject(error: Error): void;
}

export class ScanWorker implements ScanApi {
    // Not `new Worker(new URL(…))`: @nativescript/vite does not recognise what Rolldown makes of that, and the
    // app looks for the file outside itself.
    private readonly worker = new Worker(`~${workerUrl}`);
    private readonly waiting = new Map<number, Waiting>();
    private calls = 0;

    constructor() {
        this.worker.onmessage = ({ data }: { data: Answer }) => {
            const waiting = this.waiting.get(data.call);
            this.waiting.delete(data.call);
            if ('error' in data) waiting?.reject(new Error(_(data.error)));
            else waiting?.resolve(data.value as never);
        };
        this.worker.onerror = (error) => {
            console.error(`scan worker: ${error.message}`);
            this.failAll();
        };
    }

    open: ScanApi['open'] = (...args) => this.call('open', args);
    preview: ScanApi['preview'] = (...args) => this.call('preview', args);
    finish: ScanApi['finish'] = (...args) => this.call('finish', args);

    close(): void {
        this.worker.terminate();
        this.failAll();
    }

    private call<T>(method: keyof ScanApi, args: unknown[]): Promise<T> {
        const call = ++this.calls;
        return new Promise<T>((resolve, reject) => {
            this.waiting.set(call, { resolve, reject });
            this.worker.postMessage({ call, method, args });
        });
    }

    private failAll(): void {
        for (const { reject } of this.waiting.values()) {
            reject(new Error(_('The background task stopped while it was working.')));
        }
        this.waiting.clear();
    }
}
