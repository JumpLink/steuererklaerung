/** <BhKontoFintsPage> — bookings from a bank over FinTS. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { phoneDialogScroller } from '../widgets/responsive.ts';
import Template from './konto-fints-page.blp?template';
import { type AddAccountHost, fintsConnection } from './konto-quelle.ts';
import { revealBanner } from './util.ts';

export class BhKontoFintsPage extends Adw.NavigationPage {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhKontoFintsPage',
                Template,
                InternalChildren: ['scroller', 'bank', 'url', 'blz', 'user_id', 'product_id', 'pin', 'banner'],
            },
            this,
        );
    }

    declare private _scroller: Gtk.ScrolledWindow;
    declare private _bank: Adw.EntryRow;
    declare private _url: Adw.EntryRow;
    declare private _blz: Adw.EntryRow;
    declare private _user_id: Adw.EntryRow;
    declare private _product_id: Adw.EntryRow;
    declare private _pin: Adw.PasswordEntryRow;
    declare private _banner: Adw.Banner;

    constructor(private readonly host: AddAccountHost) {
        super();
        phoneDialogScroller(this._scroller, host.narrowSource);
    }

    private _onSettings(): void {
        this.host.openSettings();
    }

    private _onNext(): void {
        const rows = [this._bank, this._url, this._blz, this._user_id, this._product_id, this._pin];
        const [name, url, blz, userId, productId, pin] = rows.map((row) => row.get_text().trim());
        // Name the empty ones: "all fields are required" makes a person check all six again.
        const empty = rows.filter((row) => !row.get_text().trim()).map((row) => row.get_title());
        if (empty.length > 0)
            return revealBanner(this._banner, fmt(_('Still empty: {fields}'), { fields: empty.join(', ') }));
        void this.host
            .next(fintsConnection({ name, url, blz, userId, productId, pin }))
            .catch((err: unknown) => revealBanner(this._banner, errorText(err)));
    }
}
