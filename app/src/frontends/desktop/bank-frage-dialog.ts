/**
 * <BhBankFrageDialog> — one question of the bank, one answer: a TAN or the PIN. What is typed goes to the
 * caller and nowhere else.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import Template from './bank-frage-dialog.blp?template';
import { _ } from './i18n.ts';

export interface BankQuestion {
    heading: string;
    body: string;
    kind: 'tan' | 'pin';
}

export class BhBankFrageDialog extends Adw.AlertDialog {
    static {
        GObject.registerClass({ GTypeName: 'BhBankFrageDialog', Template, InternalChildren: ['tan', 'pin'] }, this);
    }

    declare private _tan: Gtk.Entry;
    declare private _pin: Gtk.PasswordEntry;

    /**
     * Resolves with the entered text. Rejects when the person cancels or enters nothing: an empty answer
     * sent to the bank would count as a wrong one and burn an attempt.
     */
    ask(parent: Gtk.Widget, { heading, body, kind }: BankQuestion): Promise<string> {
        const entry = kind === 'pin' ? this._pin : this._tan;
        this.set_heading(heading);
        this.set_body(body);
        this._tan.set_visible(kind === 'tan');
        this._pin.set_visible(kind === 'pin');
        return new Promise((resolve, reject) => {
            this.choose(parent, null, (_s, res) => {
                const answered = this.choose_finish(res) === 'ok';
                const text = (entry.get_text() ?? '').trim();
                if (!answered) reject(new Error(_('Cancelled — the bank received no answer.')));
                else if (text === '') reject(new Error(_('Nothing entered — the bank received no answer.')));
                else resolve(text);
            });
            entry.grab_focus();
        });
    }
}
