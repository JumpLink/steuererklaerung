/**
 * <BhEricPinDialog> — asks for the PIN of the certificate. The PIN is only handed back: the caller gives it
 * straight to the keyring, it never reaches the settings.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { keyringNote } from '../data/elster-secret.ts';
import { _, fmt } from '../i18n.ts';
import Template from './eric-pin-dialog.blp?template';

export class BhEricPinDialog extends Adw.AlertDialog {
    static {
        GObject.registerClass({ GTypeName: 'BhEricPinDialog', Template, InternalChildren: ['pin'] }, this);
    }

    declare private _pin: Adw.PasswordEntryRow;

    /** The PIN as it was typed, or null when the person cancelled or typed nothing. */
    ask(parent: Gtk.Widget): Promise<string | null> {
        this.set_body(fmt(_('{note} Never in clear text in the configuration.'), { note: keyringNote() }));
        return new Promise((resolve) => {
            this.choose(parent, null, (_source, res) =>
                resolve(this.choose_finish(res) === 'save' ? this._pin.get_text() || null : null),
            );
        });
    }
}
