/** <BhAbhilfeKnopf> — the one way out of a page that could not load. */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import Template from './abhilfe-knopf.blp?template';

export class BhAbhilfeKnopf extends Gtk.Button {
    static {
        GObject.registerClass({ GTypeName: 'BhAbhilfeKnopf', Template }, this);
    }

    constructor(
        label: string,
        private readonly run: () => void,
    ) {
        super({ label });
    }

    private _onClicked(): void {
        this.run();
    }
}
