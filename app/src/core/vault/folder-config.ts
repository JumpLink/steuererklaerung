/**
 * The shared folder as the person set it, and what the node keeps for it (ADR 0006, step 6). Every device
 * names the folder by its own path. Neither file is in a backup: they belong to this device.
 */

import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';

import { z } from 'zod';

import { currentBackupSources, type BackupSources } from '../actions/backup.ts';
import { DeviceFiles } from '../devices/files.ts';
import { writePrivate } from '../lib/private-file.ts';
import { VaultError } from './state.ts';

const ChoiceSchema = z.object({ path: z.string().min(1) }).nullable();

const NotesSchema = z.object({
    /** The devices that read in the folder, by id: what is meant for one of them is encrypted to its key. */
    readers: z.record(z.string(), z.string()).default({}),
    /** The key everything in the folder is encrypted to. A new one is made when a reader is revoked. */
    box: z.object({ identity: z.string(), recipient: z.string(), nameKey: z.string() }).nullable().default(null),
    /** The files of the state that lies there now. A reader may still be busy with it when the next one comes. */
    files: z.array(z.string()).default([]),
    /** The state that lies there now, and since when. */
    left: z.object({ state: z.string(), at: z.string() }).nullable().default(null),
});
/** What the node of a main device keeps for the folder. */
export type FolderNotes = z.infer<typeof NotesSchema>;

const choicePath = (dir: string): string => join(dir, 'folder.json');
const notesPath = (dir: string): string => join(dir, 'folder-box.json');

/** The folder this device shares the books through, or null. */
export function sharedFolder(deviceDir: string): string | null {
    const file = choicePath(deviceDir);
    return existsSync(file) ? (ChoiceSchema.parse(JSON.parse(readFileSync(file, 'utf-8')))?.path ?? null) : null;
}

export function readFolderNotes(deviceDir: string): FolderNotes {
    const file = notesPath(deviceDir);
    return NotesSchema.parse(existsSync(file) ? JSON.parse(readFileSync(file, 'utf-8')) : {});
}

export function writeFolderNotes(deviceDir: string, notes: FolderNotes): void {
    writePrivate(notesPath(deviceDir), `${JSON.stringify(notes)}\n`);
}

const contains = (outer: string, inner: string): boolean => inner === outer || inner.startsWith(outer + sep);

/** Set the folder, or null for none. What lies in the former one stays there. */
export function setSharedFolder(
    path: string | null,
    {
        files = new DeviceFiles(),
        sources = currentBackupSources(),
    }: { files?: DeviceFiles; sources?: BackupSources } = {},
): { folder: string | null } {
    if (path === null) {
        writePrivate(choicePath(files.dir), 'null\n');
        return { folder: null };
    }
    if (!isAbsolute(path)) throw new VaultError('bad-folder', 'Name the folder with its full path.');
    if (!existsSync(path) || !statSync(path).isDirectory()) {
        throw new VaultError('bad-folder', `There is no folder ${path}.`);
    }
    const folder = resolve(path);
    const place = realpathSync(folder);
    try {
        accessSync(folder, constants.R_OK | constants.W_OK);
    } catch {
        throw new VaultError('bad-folder', `The app may not write in ${path}.`);
    }
    // The books would hold a copy of themselves, and every copy would be a new state.
    for (const own of [sources.storeDir, dirname(sources.manifestPath), files.dir]) {
        const real = existsSync(own) ? realpathSync(own) : own;
        if (contains(real, place) || contains(place, real)) {
            throw new VaultError('bad-folder', 'Choose a folder outside the data of this app.');
        }
    }
    writePrivate(choicePath(files.dir), `${JSON.stringify({ path: folder })}\n`);
    return { folder };
}
