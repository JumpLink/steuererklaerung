/** <BhBelegEingangRow> — one receipt of the queue. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { deDate, eur } from '../../../core/lib/format.ts';
import type { DmsDocument } from '../../../core/presenters/belege.ts';
import { _, fmt } from '../i18n.ts';
import Template from './beleg-eingang-row.blp?template';
import { markup } from './util.ts';

export class BhBelegEingangRow extends Adw.ActionRow {
    static {
        GObject.registerClass(
            { GTypeName: 'BhBelegEingangRow', Template, InternalChildren: ['amount', 'check'] },
            this,
        );
    }

    declare private _amount: Gtk.Label;
    declare private _check: Gtk.Image;

    constructor(readonly doc: DmsDocument) {
        super();
        const { created, invoiceNumber } = doc;
        const facts = [created && deDate(created), invoiceNumber && fmt(_('No. {number}'), { number: invoiceNumber })];
        this.set_subtitle(markup(facts.filter(Boolean).join('  ·  ')));
        const amount = doc.gross ?? doc.net;
        this._amount.set_label(amount != null ? eur(amount) : '');
        this.confirmed = false;
    }

    set confirmed(on: boolean) {
        const sender = markup(this.doc.correspondent?.trim() || this.doc.title?.trim() || _('(untitled)'));
        this.set_title(on ? `<s>${sender}</s>` : sender);
        this._check.set_visible(on);
    }
}
