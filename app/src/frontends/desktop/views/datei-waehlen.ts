/**
 * Let the person choose files, and answer their paths. Closing the chooser is no error: the answer is empty.
 *
 * One filter is set as the default and in no list: GTK then applies it alone, and the phone needs no
 * `Gio.ListStore` of filters, which its real Gio cannot hold.
 */

import Gio from '@girs/gio-2.0';
import Gtk from '@girs/gtk-4.0';

/** Any number of files: receipts arrive as a stack. */
export async function pickFiles(parent: Gtk.Window, title: string, filter: Gtk.FileFilter): Promise<string[]> {
    const dialog = new Gtk.FileDialog({ title, defaultFilter: filter });
    return new Promise((resolve) => {
        dialog.open_multiple(parent, null, (_source, result) => {
            try {
                const files = dialog.open_multiple_finish(result);
                const paths: string[] = [];
                for (let i = 0; i < (files?.get_n_items() ?? 0); i++) {
                    const path = (files?.get_item(i) as Gio.File | null)?.get_path();
                    if (path) paths.push(path);
                }
                resolve(paths);
            } catch {
                resolve([]);
            }
        });
    });
}

export async function pickFile(parent: Gtk.Window, title: string, filter: Gtk.FileFilter): Promise<string | null> {
    const dialog = new Gtk.FileDialog({ title, defaultFilter: filter });
    return new Promise((resolve) => {
        dialog.open(parent, null, (_source, result) => {
            try {
                resolve(dialog.open_finish(result)?.get_path() ?? null);
            } catch {
                resolve(null);
            }
        });
    });
}
