/** <BhOffeneZeitRow> — the time of one project that is on no invoice yet, with the way to one. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import Template from './offene-zeit-row.blp?template';

export class BhOffeneZeitRow extends Adw.ActionRow {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhOffeneZeitRow',
                Template,
                InternalChildren: ['duration', 'invoice', 'no_customer'],
            },
            this,
        );
    }

    declare private _duration: Gtk.Label;
    declare private _invoice: Gtk.Button;
    declare private _no_customer: Gtk.Label;

    /** `invoice` is null while the time has no customer. */
    constructor(
        words: { title: string; subtitle: string; duration: string },
        private readonly invoice: (() => void) | null,
    ) {
        super();
        this.set_title(words.title);
        this.set_subtitle(words.subtitle);
        this._duration.set_label(words.duration);
        this._invoice.set_visible(invoice != null);
        this._no_customer.set_visible(invoice == null);
    }

    private _onInvoice(): void {
        this.invoice?.();
    }
}
