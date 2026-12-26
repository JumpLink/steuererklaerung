/** <BhAbsendenErfolgDialog> — the return has arrived at the Finanzamt, with the ticket that proves it. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { _, fmt } from '../i18n.ts';
import Template from './absenden-erfolg-dialog.blp?template';

export class BhAbsendenErfolgDialog extends Adw.AlertDialog {
    static {
        GObject.registerClass({ GTypeName: 'BhAbsendenErfolgDialog', Template }, this);
    }

    /** Resolves once the person has read it. */
    tell(parent: Gtk.Widget, form: string, ticket: string | null | undefined): Promise<void> {
        this.set_body(
            [
                fmt(_('“{form}” has arrived bindingly at the Finanzamt.'), { form }),
                fmt(_('Transfer ticket: {ticket}'), { ticket: ticket || '—' }),
            ].join('\n\n'),
        );
        return new Promise((resolve) => this.choose(parent, null, () => resolve()));
    }
}
