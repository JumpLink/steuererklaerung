/** Hand a file to the person: open it in the program they have for it, or save it where they choose. */

import Gio from '@girs/gio-2.0';
import GLib from '@girs/glib-2.0';
import Gtk from '@girs/gtk-4.0';

import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { showToast } from '../toast.ts';
import { errorDialog } from './dialogs.ts';

export function windowOf(widget: Gtk.Widget): Gtk.Window | null {
    const root = widget.get_root();
    return root instanceof Gtk.Window ? root : null;
}

/** The other program gets a copy in `folder` of the cache, so the original cannot be changed. */
export function openCopy(parent: Gtk.Widget, folder: string, filename: string, bytes: Uint8Array): void {
    const dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'steuererklaerung', folder]);
    GLib.mkdir_with_parents(dir, 0o755);
    const path = GLib.build_filenamev([dir, filename]);
    GLib.file_set_contents(path, bytes);
    // Closing the question which program to use is no error.
    new Gtk.FileLauncher({ file: Gio.File.new_for_path(path) }).launch(windowOf(parent), null, () => {});
}

/** Show the folder `path` belongs in. A new one: on a fresh system it is not there yet. */
export function openFolderOf(parent: Gtk.Widget, path: string): void {
    const dir = GLib.path_get_dirname(path);
    if (GLib.mkdir_with_parents(dir, 0o700) !== 0) {
        console.error(`[app] cannot create ${dir}`);
        return;
    }
    new Gtk.FileLauncher({ file: Gio.File.new_for_path(dir) }).launch(windowOf(parent), null, () => {});
}

/**
 * Save already-rendered bytes (a PDF, an XML) where the person chooses. The content goes to the chosen file
 * directly and not as a copy of a local one: on a phone the destination is a document without a path.
 */
export function saveFileViaDialog(widget: Gtk.Widget, filename: string, bytes: Uint8Array, what: string): void {
    const dialog = new Gtk.FileDialog({ initialName: filename });
    const failed = (err: unknown): void => {
        if (err instanceof GLib.Error && err.matches(Gtk.DialogError, Gtk.DialogError.DISMISSED)) return;
        void errorDialog(widget, _('Could not save'), errorText(err));
    };
    dialog.save(widget.get_root() as Gtk.Window | null, null, (_dialog, chosen) => {
        try {
            const file = dialog.save_finish(chosen);
            if (!file) return;
            // The only mode the files of a phone know.
            const flags = Gio.FileCreateFlags.NONE;
            file.replace_contents_bytes_async(new GLib.Bytes(bytes), null, false, flags, null, (_file, written) => {
                try {
                    file.replace_contents_finish(written);
                    showToast(fmt(_('{what} saved'), { what }));
                } catch (err) {
                    failed(err);
                }
            });
        } catch (err) {
            failed(err);
        }
    });
}
