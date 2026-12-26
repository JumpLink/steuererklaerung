/**
 * <BhUstvaQuartal> — one quarter of the VAT return: the figures of the form, and behind them the
 * receipts they come from, so that they can be checked before the file goes to Mein ELSTER.
 *
 * A receipt in another currency needs the official rate; without it the receipt would silently be
 * missing from the figures. So saving is not offered then, but loading the rates is.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { UstvaDocumentDetail } from '../../../core/elster/ustva-aggregate.ts';
import { deDate, eur } from '../../../core/lib/format.ts';
import type { UstvaQuarter } from '../data/ustva.ts';
import { _, fmt } from '../i18n.ts';
import '../widgets/glossary-help.ts';
import type { BhGlossaryHelp } from '../widgets/glossary-help.ts';
import { BhAmountRow } from './amount-row.ts';
import Template from './ustva-quartal.blp?template';

type Offset = NonNullable<UstvaQuarter['vorsteuerOhneZahlung']>[number];

export class BhUstvaQuartal extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhUstvaQuartal',
                Template,
                InternalChildren: [
                    'save',
                    'load_rates',
                    'net_19',
                    'net_7',
                    'vat_out',
                    'vat_out_help',
                    'vat_in',
                    'vat_in_help',
                    'payable',
                    'payable_help',
                    'missing_rates',
                    'receipts',
                    'offset',
                ],
            },
            this,
        );
    }

    declare private _save: Gtk.Button;
    declare private _load_rates: Gtk.Button;
    declare private _net_19: BhAmountRow;
    declare private _net_7: BhAmountRow;
    declare private _vat_out: BhAmountRow;
    declare private _vat_out_help: BhGlossaryHelp;
    declare private _vat_in: BhAmountRow;
    declare private _vat_in_help: BhGlossaryHelp;
    declare private _payable: BhAmountRow;
    declare private _payable_help: BhGlossaryHelp;
    declare private _missing_rates: Adw.ActionRow;
    declare private _receipts: Adw.ExpanderRow;
    declare private _offset: Adw.ExpanderRow;

    /** `loadRates` settles once the rates are there or could not be loaded. */
    constructor(
        q: UstvaQuarter,
        year: number,
        private readonly actions: { save: () => void; loadRates: () => Promise<void> },
    ) {
        super();
        // markup-ok: numbers / catalogue text only
        this.set_title(`Q${q.quarter} ${year}`);
        this.fillFigures(q);
        this.fillMissingRates(q.missingBmfRates);
        this.fillReceipts(q);
        this.fillOffset(q.vorsteuerOhneZahlung ?? []);
    }

    private fillFigures({ aggregate: a, zahllast }: UstvaQuarter): void {
        this._net_19.fill({}, eur(a.net_19));
        this._net_7.fill({}, eur(a.net_7));
        this._net_7.set_visible(a.net_7 > 0);
        this._vat_out.fill({}, eur(a.vat_out));
        this._vat_out_help.explain('vereinnahmte-ust');
        this._vat_in.fill({}, eur(a.vat_in));
        this._vat_in_help.explain('vorsteuer');
        if (zahllast < 0) this._payable.fill({}, eur(zahllast), 'success', 'heading');
        else this._payable.fill({}, eur(zahllast), 'heading');
        this._payable_help.explain('ust-zahllast');
    }

    private fillMissingRates(missing: UstvaQuarter['missingBmfRates']): void {
        const blocked = missing.length > 0;
        this._save.set_visible(!blocked);
        this._load_rates.set_visible(blocked);
        this._missing_rates.set_visible(blocked);
        if (!blocked) return;
        const rates = missing.map((m) => `#${m.id} ${m.currency} ${m.month}`).join(', ');
        this._load_rates.set_tooltip_text(
            fmt(_('Load the missing BMF conversion rates ({rates}) from bundesfinanzministerium.de'), { rates }),
        );
        this._missing_rates.set_subtitle(
            `${rates} — ${_('“Load rates” fetches them from the Bundesfinanzministerium.')}`,
        );
    }

    private fillReceipts({ outgoing, incoming }: UstvaQuarter): void {
        this._receipts.set_subtitle(
            // markup-ok: numbers / catalogue text only
            [fmt(_('{n} outgoing'), { n: outgoing.length }), fmt(_('{n} incoming'), { n: incoming.length })].join(
                ' · ',
            ),
        );
        for (const d of outgoing) this._receipts.add_row(receiptRow(d, _('Outgoing')));
        for (const d of incoming) this._receipts.add_row(receiptRow(d, _('Incoming')));
    }

    private fillOffset(invoices: readonly Offset[]): void {
        this._offset.set_visible(invoices.length > 0);
        this._offset.set_subtitle(fmt(_('{n} invoices settled by offset'), { n: invoices.length }));
        for (const i of invoices) {
            const facts = [deDate(i.datum), fmt(_('net {amount}'), { amount: eur(i.netto) })];
            if (i.rechnungsnummer) facts.push(i.rechnungsnummer);
            this._offset.add_row(
                new BhAmountRow().fill({ title: i.bezeichnung, subtitle: facts.join(' · ') }, eur(i.vorsteuer)),
            );
        }
    }

    private _onSave(): void {
        this.actions.save();
    }

    private _onLoadRates(): void {
        this._load_rates.set_sensitive(false);
        this._load_rates.set_label(_('Loading …'));
        void this.actions.loadRates().finally(() => {
            this._load_rates.set_sensitive(true);
            this._load_rates.set_label(_('Load rates'));
        });
    }
}

function receiptRow(d: UstvaDocumentDetail, direction: string): BhAmountRow {
    const facts = [direction, d.date_used ? deDate(d.date_used) : '—'];
    if (d.total_net != null) facts.push(fmt(_('net {amount}'), { amount: eur(d.total_net) }));
    if (d.invoice_currency && d.invoice_currency.toUpperCase() !== 'EUR') facts.push(d.invoice_currency);
    return new BhAmountRow().fill(
        { title: d.title ?? `#${d.id}`, subtitle: facts.join(' · ') },
        eur(d.tax_amount ?? 0),
    );
}
