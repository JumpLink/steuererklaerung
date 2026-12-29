import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import { writeWhole } from './whole-file.ts';

function write(path: string, content: string | Uint8Array, sync: boolean): void {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeWhole(path, content, { mode: 0o600, sync });
}

/** Write a file only its owner reads, whole or not at all. */
export function writePrivate(path: string, content: string | Uint8Array): void {
    write(path, content, true);
}

/** {@link writePrivate} for what a running process says about itself: written often, worth nothing after a restart. */
export function writeNote(path: string, content: string): void {
    write(path, content, false);
}
