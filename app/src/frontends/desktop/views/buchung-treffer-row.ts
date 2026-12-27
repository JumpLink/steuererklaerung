/** <BhBuchungTrefferRow> — one booking a receipt may belong to, and how well it fits. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { deDate, eur } from '../../../core/lib/format.ts';
import type { LinkCandidate } from '../../../core/lib/transactions/link-candidates.ts';
import { _ } from '../i18n.ts';
import Template from './buchung-treffer-row.blp?template';
import { showScore } from './score-badge.ts';

export class BhBuchungTrefferRow extends Adw.ActionRow {
    static {
        GObject.registerClass(
            { GTypeName: 'BhBuchungTrefferRow', Template, InternalChildren: ['choice', 'score', 'amount'] },
            this,
        );
    }

    declare private _choice: Gtk.CheckButton;
    declare private _score: Gtk.Label;
    declare private _amount: Gtk.Label;

    /** @param sibling another row of the same list, so that choosing one lets go of the other. */
    constructor(
        candidate: LinkCandidate,
        chosen: boolean,
        sibling: BhBuchungTrefferRow | null,
        private readonly onChosen: () => void,
    ) {
        super();
        const { counterparty, title, date, reasons, score, amount } = candidate;
        this.set_title(counterparty?.trim() || title?.trim() || _('Transaction'));
        this.set_subtitle([deDate(date), ...reasons].join('  ·  '));
        showScore(this._score, score);
        this._amount.set_label(eur(amount));
        this._amount.add_css_class(amount < 0 ? 'error' : 'success');
        if (sibling) this._choice.set_group(sibling._choice);
        this.filled = false;
        this._choice.set_active(chosen);
        this.filled = true;
    }

    declare private filled: boolean;

    private _onToggled(): void {
        if (this.filled && this._choice.get_active()) this.onChosen();
    }
}
