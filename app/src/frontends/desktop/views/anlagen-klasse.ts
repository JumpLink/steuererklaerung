/** <BhAnlagenKlasse> — the assets of one class, and what they come to together. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { afaGroupTotals, type AfaResult, type AnlagegutArt } from '../../../core/elster/afa.ts';
import { eur } from '../../../core/lib/format.ts';
import { BhAnlageRow } from './anlage-row.ts';
import Template from './anlagen-klasse.blp?template';
import { GroupRows } from './util.ts';

export class BhAnlagenKlasse extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            { GTypeName: 'BhAnlagenKlasse', Template, InternalChildren: ['subtotal', 'afa', 'book_value'] },
            this,
        );
    }

    declare private _subtotal: Adw.ActionRow;
    declare private _afa: Gtk.Label;
    declare private _book_value: Gtk.Label;
    private readonly assets: GroupRows;

    constructor() {
        super();
        this.assets = new GroupRows(this, [this._subtotal]);
    }

    /** `bookings` says per asset which bookings paid for it. */
    fill(result: AfaResult, art: AnlagegutArt, bookings: ReadonlyMap<string, string[]>): void {
        const assets = result.assets.filter((a) => a.art === art);
        this.assets.fill(assets.map((a) => new BhAnlageRow(a, bookings.get(a.id)?.length ?? 0)));
        this.set_visible(assets.length > 0);
        // With one class only, the subtotal would just repeat the totals above.
        this._subtotal.set_visible(assets.length < result.assets.length);
        const { afa, buchwertEnde } = afaGroupTotals(result, art);
        this._afa.set_label(eur(afa));
        this._book_value.set_label(eur(buchwertEnde));
    }
}
