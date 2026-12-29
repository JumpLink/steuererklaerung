import {
    chmodSync,
    closeSync,
    cpSync,
    existsSync,
    fsyncSync,
    openSync,
    readdirSync,
    readFileSync,
    realpathSync,
    renameSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

/** Force a written file onto the disk. A rename may get there before the content does: after a power loss the file is empty. */
export function syncFile(path: string): void {
    // Windows flushes only what is open for writing; elsewhere a read-only file must do.
    const fd = openSync(path, process.platform === 'win32' ? 'r+' : 'r');
    try {
        fsyncSync(fd);
    } finally {
        closeSync(fd);
    }
}

/** {@link syncFile} for every file below `dir`. */
export function syncTree(dir: string): void {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) syncTree(path);
        else if (entry.isFile()) syncFile(path);
    }
}

/**
 * Write a file so that everybody, also after a crash or a power loss, reads the old or the new
 * content. Without `mode` an existing file keeps its permissions. A link is followed, not replaced.
 * `sync: false` saves some milliseconds for a file that may be lost with the power.
 */
export function writeWhole(path: string, content: string | Uint8Array, opts: { mode?: number; sync?: boolean } = {}): void {
    const target = existsSync(path) ? realpathSync(path) : path;
    const mode = opts.mode ?? (existsSync(target) ? statSync(target).mode & 0o777 : undefined);
    const part = `${target}.${process.pid}.tmp`;
    try {
        writeFileSync(part, content, mode === undefined ? {} : { mode });
        if (mode !== undefined) chmodSync(part, mode);
        if (opts.sync !== false) syncFile(part);
        renameSync(part, target);
    } catch (err) {
        rmSync(part, { force: true });
        throw err;
    }
}

/** Copy a folder. `last`, the file that tells whether the copy is there, appears when all others are on the disk. */
export function copyWhole(from: string, to: string, last: string): void {
    const skipped = resolve(from, last);
    cpSync(from, to, { recursive: true, filter: (path) => resolve(path) !== skipped });
    syncTree(to);
    writeWhole(join(to, last), readFileSync(skipped));
}
