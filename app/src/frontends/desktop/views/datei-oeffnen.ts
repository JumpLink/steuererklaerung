/** Hand a file to the program the person has for it. */

import Gio from '@girs/gio-2.0';
import GLib from '@girs/glib-2.0';
import Gtk from '@girs/gtk-4.0';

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
