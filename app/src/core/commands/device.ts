/**
 * This device's id — the name the journal files a command under (ADR 0006 point 4).
 *
 * A random UUID, made once and kept in the app's data directory. It is NOT a key and NOT a
 * secret: it names the device in the trail, so a person can later see "this change came from the
 * laptop". The device KEYS (ADR 0006 point 15) are a different thing and do not live here.
 *
 * The file lives next to the other per-user state, 0600, and is written once. A device whose
 * file is gone is a new device to the journal — which is the honest reading, not a bug.
 */

import { chmodSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { randomUUID } from 'node:crypto';

import { writePrivate } from '../lib/private-file.ts';
import { userDataDir } from '../paths.ts';

export const DEVICE_ID_FILE = 'device-id';

export interface DeviceIdOptions {
    /** Defaults to the app's data directory; tests point it at a temp directory. */
    dir?: string;
}

/** Where the device id is kept. */
export function deviceIdPath(dir: string = userDataDir()): string {
    return join(dir, DEVICE_ID_FILE);
}

let cached: { path: string; id: string } | null = null;

/**
 * This device's id — read from the file, or made once and written there.
 *
 * The file's content is the bare UUID. A file with something else in it is not silently
 * accepted: a wrong id would put a device's commands under a name nobody can trace back, so the
 * file is replaced and a fresh id made.
 */
export function deviceId(opts: DeviceIdOptions = {}): string {
    const path = deviceIdPath(opts.dir ?? userDataDir());
    if (cached && cached.path === path) return cached.id;

    mkdirSync(path.replace(/[/\\][^/\\]*$/, ''), { recursive: true, mode: 0o700 });
    let id: string | null = null;
    if (existsSync(path)) {
        const raw = readFileSync(path, 'utf-8').trim();
        id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw) ? raw : null;
    }
    if (!id) {
        id = randomUUID();
        writePrivate(path, `${id}\n`);
    }
    // `mode` only applies when the file is created; an existing file keeps its old bits.
    chmodSync(path, 0o600);
    cached = { path, id };
    return id;
}

/** Forget the cached id — for tests that switch the directory. */
export function resetDeviceIdCache(): void {
    cached = null;
}
