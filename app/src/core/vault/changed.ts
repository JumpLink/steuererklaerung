/**
 * The books here changed because of another device: a new state was taken over, or the main device
 * did what a copy asked for. The process that runs the node says so with this file, and a window
 * that has the books open watches it and reads them again.
 */

import { join } from 'node:path';

import { devicesDir } from '../devices/files.ts';
import { writePrivate } from '../lib/private-file.ts';

export const BOOKS_CHANGED_FILE = 'books-changed';

export function noteBooksChanged(dir: string = devicesDir()): void {
    writePrivate(join(dir, BOOKS_CHANGED_FILE), `${new Date().toISOString()}\n`);
}
