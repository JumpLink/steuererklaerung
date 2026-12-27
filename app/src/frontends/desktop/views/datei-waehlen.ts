/** Let the person choose files. Closing the chooser is no error: the answer is empty. */

import type Gio from '@girs/gio-2.0';
import Gtk from '@girs/gtk-4.0';

import { type ChosenFile, chosenFile } from './chosen-file.ts';

/** Which files the chooser offers, with the words for them. */
export interface FileKind {
    name: string;
    /** File endings without the dot, in small letters; `.PDF` counts as `pdf`. */
    suffixes?: readonly string[];
    mimeType?: string;
}

/**
 * The filter is set as the default and in no list: GTK then applies it alone, and the phone needs no
 * `Gio.ListStore` of filters, which its real Gio cannot hold.
 */
function chooser(title: string, { name, suffixes = [], mimeType }: FileKind): Gtk.FileDialog {
    const defaultFilter = new Gtk.FileFilter({ name });
    for (const suffix of suffixes) defaultFilter.add_suffix(suffix);
    if (mimeType) defaultFilter.add_mime_type(mimeType);
    return new Gtk.FileDialog({ title, defaultFilter });
}

/** Any number of files: receipts arrive as a stack. */
export async function pickFiles(parent: Gtk.Window, title: string, kind: FileKind): Promise<ChosenFile[]> {
    const dialog = chooser(title, kind);
    return new Promise((resolve) => {
        dialog.open_multiple(parent, null, (_source, result) => {
            try {
                const files = dialog.open_multiple_finish(result);
                const chosen: ChosenFile[] = [];
                for (let i = 0; i < (files?.get_n_items() ?? 0); i++) {
                    chosen.push(chosenFile(files?.get_item(i) as Gio.File));
                }
                resolve(chosen);
            } catch {
                resolve([]);
            }
        });
    });
}

export async function pickFile(parent: Gtk.Window, title: string, kind: FileKind): Promise<ChosenFile | null> {
    const dialog = chooser(title, kind);
    return new Promise((resolve) => {
        dialog.open(parent, null, (_source, result) => {
            try {
                const file = dialog.open_finish(result);
                resolve(file && chosenFile(file));
            } catch {
                resolve(null);
            }
        });
    });
}
