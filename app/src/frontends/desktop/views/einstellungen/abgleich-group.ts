/** <BhAbgleichGroup> — Einstellungen: what the app fetches on its own, and how often. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import type { AppSettings } from '../../data/settings.ts';
import Template from './abgleich-group.blp?template';
import type { Formular } from './formular.ts';

export class BhAbgleichGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhAbgleichGroup',
                Template,
                InternalChildren: ['automatic', 'invoices', 'transactions', 'receipts'],
            },
            this,
        );
    }

    declare private _automatic: Adw.SwitchRow;
    declare private _invoices: Adw.SpinRow;
    declare private _transactions: Adw.SpinRow;
    declare private _receipts: Adw.SpinRow;

    fill(form: Formular, { sync }: AppSettings): void {
        form.toggle(this._automatic, sync.enabled, (on) => (sync.enabled = on));
        form.number(this._invoices, sync.invoicesMinutes, (n) => (sync.invoicesMinutes = Math.round(n)));
        form.number(this._transactions, sync.transactionsMinutes, (n) => (sync.transactionsMinutes = Math.round(n)));
        form.number(this._receipts, sync.paperlessMinutes, (n) => (sync.paperlessMinutes = Math.round(n)));
    }
}
