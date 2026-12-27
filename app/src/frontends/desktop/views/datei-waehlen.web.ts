/**
 * Let the person choose files with the browser's own chooser.
 *
 * Not through `Gtk.FileDialog`: a browser without File System Access would keep a copy of every receipt in
 * its storage, where nobody looks for it and nobody deletes it.
 */

import type Gtk from '@girs/gtk-4.0';

import type { ChosenFile } from './chosen-file.ts';
import type { FileKind } from './datei-waehlen.ts';

function choose({ suffixes = [], mimeType }: FileKind, multiple: boolean): Promise<ChosenFile[]> {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = multiple;
    input.accept = [...suffixes.map((suffix) => `.${suffix}`), ...(mimeType ? [mimeType] : [])].join(',');
    return new Promise((resolve) => {
        input.addEventListener('change', () => {
            const files = [...(input.files ?? [])];
            resolve(
                files.map((file) => ({
                    filename: file.name,
                    read: async () => new Uint8Array(await file.arrayBuffer()),
                })),
            );
        });
        input.addEventListener('cancel', () => resolve([]));
        input.click();
    });
}

export const pickFiles = (_parent: Gtk.Window, _title: string, kind: FileKind): Promise<ChosenFile[]> =>
    choose(kind, true);

export async function pickFile(_parent: Gtk.Window, _title: string, kind: FileKind): Promise<ChosenFile | null> {
    return (await choose(kind, false))[0] ?? null;
}
