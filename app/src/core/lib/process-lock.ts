/**
 * A lock file one process holds: the backup, the device node and the device list all need "only one
 * of us at a time", across the app, the CLI and the headless `steuer serve`.
 *
 * The file is taken with an exclusive create and names its holder. A lock left behind by a process
 * that no longer runs (killed, crashed) is removed and taken over once.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface LockHolder {
    pid: number;
    startedAt: string;
    reason: string;
}

export type LockResult =
    | { ok: true; release: () => void }
    /** `holder` is null when the lock file is unreadable: the holder may be writing it right now. */
    | { ok: false; holder: LockHolder | null };

/** Linux answers from /proc; elsewhere a lock is only stale once its process cannot be signalled. */
export function processAlive(pid: number): boolean {
    if (existsSync('/proc/self')) return existsSync(`/proc/${pid}`);
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}

/** Take the lock at `path`, or say who holds it. */
export function takeProcessLock(
    path: string,
    reason: string,
    isAlive: (pid: number) => boolean = processAlive,
): LockResult {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const content = `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), reason })}\n`;
    let holder: LockHolder | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            writeFileSync(path, content, { flag: 'wx', mode: 0o600 });
            return { ok: true, release: () => rmSync(path, { force: true }) };
        } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
        }
        holder = null;
        try {
            holder = JSON.parse(readFileSync(path, 'utf-8')) as LockHolder;
        } catch {
            // Unreadable or half-written: treat as busy.
        }
        if (attempt > 0 || !holder || typeof holder.pid !== 'number' || isAlive(holder.pid)) break;
        rmSync(path, { force: true });
    }
    return { ok: false, holder };
}
