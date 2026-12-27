/** <BhHinweisKnopf> — one thing that can be done about a hint. */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import type { HinweisHandlung } from '../../../core/elster/hinweise.ts';
import Template from './hinweis-knopf.blp?template';

export class BhHinweisKnopf extends Gtk.Button {
    static {
        GObject.registerClass({ GTypeName: 'BhHinweisKnopf', Template }, this);
    }

    /** The first action is the suggested one, unless it only marks the hint as fine. */
    constructor({ label, target }: HinweisHandlung, hint: string, first: boolean, run: () => void) {
        super();
        this.set_label(label);
        this.set_tooltip_text(`${label}: ${hint}`);
        if (first && target.art !== 'aktion') this.add_css_class('suggested-action');
        this.connect('clicked', run);
    }
}
