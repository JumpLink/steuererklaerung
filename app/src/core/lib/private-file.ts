import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Write a file only its owner reads, so that a reader sees the old or the new content, never half of it. */
export function writePrivate(path: string, content: string): void {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const part = `${path}.${process.pid}.tmp`;
    writeFileSync(part, content, { mode: 0o600 });
    renameSync(part, path);
}
