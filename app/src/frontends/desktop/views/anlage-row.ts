/** <BhAnlageRow> — one asset: what it cost, what it loses this year and what it is worth at both ends of it. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { AfaAssetResult } from '../../../core/elster/afa.ts';
import { deDate, eur } from '../../../core/lib/format.ts';
import { _, _n, fmt } from '../i18n.ts';
import './amount-row.ts';
import type { BhAmountRow } from './amount-row.ts';
import Template from './anlage-row.blp?template';
import './wert-row.ts';
import type { BhWertRow } from './wert-row.ts';

export class BhAnlageRow extends Adw.ExpanderRow {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhAnlageRow',
                Template,
                InternalChildren: [
                    'afa',
                    'cost',
                    'acquired',
                    'life',
                    'value_start',
                    'afa_row',
                    'value_end',
                    'paid_with',
                ],
            },
            this,
        );
    }

    declare private _afa: Gtk.Label;
    declare private _cost: BhAmountRow;
    declare private _acquired: BhWertRow;
    declare private _life: BhWertRow;
    declare private _value_start: BhAmountRow;
    declare private _afa_row: BhAmountRow;
    declare private _value_end: BhAmountRow;
    declare private _paid_with: BhWertRow;

    constructor(a: AfaAssetResult, bookings: number) {
        super();
        const date = a.anschaffung ? deDate(a.anschaffung) : null;
        const years = a.nutzungsdauerJahre;
        this.set_title(a.bezeichnung.trim() || _('(no designation)'));
        this.set_subtitle(
            fmt(_('AHK {ahk} · {date} · useful life {years} y.'), {
                ahk: eur(a.ahk),
                date: date ?? _('no date'),
                years,
            }),
        );
        this._afa.set_label(eur(a.afa));
        this._cost.fill({}, eur(a.ahk));
        this._acquired.value = date ?? '—';
        this._life.value = fmt(_n('{n} year', '{n} years', years), { n: years });
        this._value_start.fill({}, eur(a.restbuchwertAnfang));
        const partial = a.months < 12 ? fmt(_('pro rata · {months}/12 months'), { months: a.months }) : undefined;
        this._afa_row.fill({ subtitle: partial }, eur(a.afa));
        this._value_end.fill({}, eur(a.restbuchwertEnde));
        this._paid_with.value = bookings ? fmt(_n('{n} booking', '{n} bookings', bookings), { n: bookings }) : null;
    }
}
