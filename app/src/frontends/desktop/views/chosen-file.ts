/**
 * A file the person chose or dropped: a name and contents, and no path. On a phone it is a document of
 * another app, in a browser it lies on another computer, and on the desktop it may be on a network drive.
 */

import type Gio from '@girs/gio-2.0';

export interface ChosenFile {
    readonly filename: string;
    read(): Promise<Uint8Array>;
}

export function chosenFile(file: Gio.File): ChosenFile {
    return {
        filename: file.get_basename() ?? file.get_uri(),
        read: () =>
            new Promise((resolve, reject) => {
                file.load_contents_async(null, (_source, result) => {
                    try {
                        resolve(file.load_contents_finish(result)[1]);
                    } catch (err) {
                        reject(err);
                    }
                });
            }),
    };
}
