/** Starts the scan worker (see read/channel.ts for the transport). */

import { Worker } from '@gjsify/web-worker';
import * as Comlink from 'comlink';

import type { WorkerChannel } from '../worker/client.ts';
import type { ScanApi } from './protocol.ts';

export function scanChannel(): WorkerChannel<ScanApi> {
    const worker = new Worker(new URL('./scanner.ts', import.meta.url), { type: 'module', name: 'steuer-scan' });
    const api = Comlink.wrap<ScanApi>(worker as unknown as Comlink.Endpoint);
    return {
        api,
        close(): void {
            api[Comlink.releaseProxy]();
            worker.terminate();
        },
    };
}
