/** <BhPruefenRow> — one transaction of the queue, with the mark that puts it into "Rule from selection". */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { grundText } from '../../../core/elster/zu-pruefen.ts';
import { deDate, eur } from '../../../core/lib/format.ts';
import type { ZuPruefenRow } from '../../../core/presenters/zu-pruefen.ts';
import { _, fmt } from '../i18n.ts';
import Template from './pruefen-row.blp?template';
import { markup } from './util.ts';

export class BhPruefenRow extends Adw.ActionRow {
    static {
        GObject.registerClass(
            { GTypeName: 'BhPruefenRow', Template, InternalChildren: ['mark', 'amount', 'check'] },
            this,
        );
    }

    declare private _mark: Gtk.CheckButton;
    declare private _amount: Gtk.Label;
    declare private _check: Gtk.Image;
    private readonly onMarked: (on: boolean) => void;

    constructor(
        readonly item: ZuPruefenRow,
        marked: boolean,
        onMarked: (on: boolean) => void,
    ) {
        super();
        this._mark.set_active(marked);
        this.onMarked = onMarked;
        this._mark.set_tooltip_text(
            fmt(_('Mark for “Rule from selection”: {name} · {date}'), {
                name: this.words,
                date: deDate(item.bookingDate),
            }),
        );
        this._amount.set_label(eur(item.amount));
    }

    private get words(): string {
        return this.item.counterparty?.trim() || this.item.purpose?.trim() || '—';
    }

    /** What was done with it, or nothing while it is open. */
    set handled(what: string | undefined) {
        const { bookingDate, grund } = this.item;
        const title = markup(this.words);
        this.set_title(what ? `<s>${title}</s>` : title);
        this.set_subtitle(markup(`${deDate(bookingDate)}  ·  ${what ?? grundText(grund)}`));
        this._check.set_visible(what != null);
        this._mark.set_sensitive(what == null);
    }

    private _onMark(): void {
        this.onMarked?.(this._mark.get_active());
    }
}
