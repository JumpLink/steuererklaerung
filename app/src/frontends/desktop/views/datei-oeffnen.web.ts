/** Hand a file to the person in a browser: show it in a new tab, or download it. */

import Gtk from '@girs/gtk-4.0';

/**
 * What a tab may show. Everything else is downloaded: a receipt somebody sent as HTML or SVG would run its
 * script as a part of this page, with the session of the person who opens it.
 */
const SHOWN: Record<string, string> = {
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
};

/** Long enough for a slow tab to load the file; the bytes stay in memory until then. */
const KEEP_MS = 60_000;

function withUrl(bytes: Uint8Array, type: string, use: (url: string) => void): void {
    const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
    use(url);
    setTimeout(() => URL.revokeObjectURL(url), KEEP_MS);
}

export function windowOf(widget: Gtk.Widget): Gtk.Window | null {
    const root = widget.get_root();
    return root instanceof Gtk.Window ? root : null;
}

function download(filename: string, bytes: Uint8Array): void {
    withUrl(bytes, 'application/octet-stream', (href) => {
        Object.assign(document.createElement('a'), { href, download: filename }).click();
    });
}

export function openCopy(_parent: Gtk.Widget, _folder: string, filename: string, bytes: Uint8Array): void {
    const type = SHOWN[filename.split('.').at(-1)?.toLowerCase() ?? ''];
    if (!type) return download(filename, bytes);
    withUrl(bytes, type, (url) => {
        // Null when the browser takes it for a popup, for instance because the answer took too long.
        if (!window.open(url, '_blank')) download(filename, bytes);
    });
}

/** Never called: `can('folders')` is false in a browser. */
export function openFolderOf(): void {}

/** Always a download: the browser asks for the place, or has one, and says that it is there. */
export function saveFileViaDialog(_widget: Gtk.Widget, filename: string, bytes: Uint8Array): void {
    download(filename, bytes);
}
