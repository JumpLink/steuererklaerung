/** <BhKontostandZeile> — one account and what is on it. */

import type Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { eur } from '../../../core/lib/format.ts';
import Template from './kontostand-zeile.blp?template';

export class BhKontostandZeile extends Gtk.Box {
    static {
        GObject.registerClass(
            { GTypeName: 'BhKontostandZeile', Template, InternalChildren: ['avatar', 'account', 'balance'] },
            this,
        );
    }

    declare private _avatar: Adw.Avatar;
    declare private _account: Gtk.Label;
    declare private _balance: Gtk.Label;

    constructor(account: string, balance: number) {
        super();
        this._avatar.set_text(account);
        this._account.set_label(account);
        this._balance.set_label(eur(balance));
    }
}
