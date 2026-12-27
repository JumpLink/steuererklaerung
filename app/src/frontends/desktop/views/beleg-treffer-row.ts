/**
 * <BhBelegTrefferRow> — one receipt to pick from: what it is, its amount and, for a suggestion of the
 * app, how well it fits.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { eur } from '../../../core/lib/format.ts';
import Template from './beleg-treffer-row.blp?template';
import { showScore } from './score-badge.ts';
import { markup } from './util.ts';

export interface BelegTreffer {
    title: string;
    subtitle: string;
    amount?: number | null;
    /** 0 to 1; left out where a person searched for the receipt. */
    score?: number;
}

export class BhBelegTrefferRow extends Adw.ActionRow {
    static {
        GObject.registerClass(
            { GTypeName: 'BhBelegTrefferRow', Template, InternalChildren: ['score', 'amount'] },
            this,
        );
    }

    declare private _score: Gtk.Label;
    declare private _amount: Gtk.Label;

    constructor(treffer: BelegTreffer) {
        super();
        this.set_title(markup(treffer.title));
        this.set_subtitle(markup(treffer.subtitle));
        this._amount.set_visible(treffer.amount != null);
        if (treffer.amount != null) this._amount.set_label(eur(treffer.amount));
        this._score.set_visible(treffer.score != null);
        if (treffer.score != null) showScore(this._score, treffer.score);
    }
}
