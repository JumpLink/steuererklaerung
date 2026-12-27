/** <BhDokumentRow> — one receipt of the year, with what is known about it and whether a transaction has it. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { deDate, eur } from '../../../core/lib/format.ts';
import type { DmsDocument } from '../../../core/presenters/belege.ts';
import { _, _n, fmt } from '../i18n.ts';
import Template from './dokument-row.blp?template';
import { rechnungsartLabel } from './rechnungsart-row.ts';

function linkText(n: number): string {
    return n > 0 ? `⇄ ${fmt(_n('{n} transaction', '{n} transactions', n), { n })}` : _('no transaction');
}

export class BhDokumentRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhDokumentRow', Template, InternalChildren: ['amount', 'arrow'] }, this);
    }

    declare private _amount: Gtk.Label;
    declare private _arrow: Gtk.Image;

    /** `edit` opens the receipt's data; without it the row only shows them. */
    constructor(d: DmsDocument, edit: (() => void) | null) {
        super();
        this.set_title(d.title?.trim() || _('(untitled)'));
        this.set_subtitle(
            [
                d.correspondent,
                d.created ? deDate(d.created) : null,
                d.invoiceNumber ? fmt(_('No. {number}'), { number: d.invoiceNumber }) : null,
                rechnungsartLabel(d),
                d.ruleOrigin ? fmt(_('via rule {rule}'), { rule: d.ruleOrigin.label }) : null,
                linkText(d.linkedTxIds.length),
            ]
                .filter(Boolean)
                .join(' · '),
        );
        const amount = d.gross ?? d.net;
        this._amount.set_visible(amount != null);
        this._amount.set_label(eur(amount ?? 0));
        this._arrow.set_visible(edit != null);
        this.set_activatable(edit != null);
        if (edit) this.connect('activated', edit);
    }
}
