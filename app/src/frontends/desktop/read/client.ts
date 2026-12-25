/** The window's side of the read worker (see worker/client.ts). */

import { WorkerClient } from '../worker/client.ts';
import type { ReadApi } from './protocol.ts';

export class ReadClient extends WorkerClient<ReadApi> {
    /** Tell the worker its memos are stale. */
    invalidate(entityId?: string, year?: number): void {
        this.notify((api) => api.invalidate(entityId, year));
    }

    /** Tell the worker to rebuild an entity's DMS provider. */
    reloadDms(entityId: string): void {
        this.notify((api) => api.reloadDms(entityId));
    }
}
