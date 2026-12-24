/** Where an action puts a file it derives, and what it answers about it. */

import { mkdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

import { defaultDataDir } from '../../paths.ts';

/**
 * Where a derived file goes when the caller names no path: `<dataDir>/exports/`, beside the ledger it
 * was derived from and never in the person's documents folder.
 */
export function exportDir(): string {
    return `${defaultDataDir()}/exports`;
}

/** The path of a derived file without a path of its own. A name built from an id cannot leave the folder. */
export function exportPath(name: string): string {
    return `${exportDir()}/${name.replace(/[/\\]/g, '_')}`;
}

/** Create the folder a file goes into. */
export function ensureFolderOf(path: string): string {
    mkdirSync(dirname(path), { recursive: true });
    return path;
}

/** The size of a written file, in bytes. */
export function fileSize(path: string): number {
    try {
        return statSync(path).size;
    } catch {
        return 0;
    }
}

/** A one-line summary of what was written. */
export function summarize(label: string, path: string, size: number, extra?: string): string {
    const kb = size >= 1024 ? `${(size / 1024).toFixed(1)} kB` : `${size} B`;
    return extra ? `${label} → ${path} (${kb}) — ${extra}` : `${label} → ${path} (${kb})`;
}
