import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The status file is older than this only when no node runs. */
export const STATUS_FRESH_MS = 20_000;

/** What the running node last did, for `get_sync_status`. */
export interface SyncProgress {
    writtenAt: number;
    /** The device a state comes from, or null while none is connected. */
    source: { id: string; name: string } | null;
    /** The newest version that device offers. */
    offered: number | null;
    receiving: { files: number; of: number } | null;
    error: { code: string; message: string; at: string } | null;
}

export function syncProgressPath(dir: string): string {
    return join(dir, 'sync.json');
}

/** What the running node wrote, or null when none runs. */
export function readSyncProgress(dir: string, now: number = Date.now()): SyncProgress | null {
    try {
        const progress = JSON.parse(readFileSync(syncProgressPath(dir), 'utf-8')) as SyncProgress;
        return Math.abs(now - progress.writtenAt) <= STATUS_FRESH_MS ? progress : null;
    } catch {
        return null;
    }
}
