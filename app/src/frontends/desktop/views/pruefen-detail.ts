/**
 * <BhPruefenDetail> — the transaction of the review queue that is looked at: what it is, why it is
 * here, and what to do with it. It shows and asks; what an answer means is the view's.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { deDate, eur } from '../../../core/lib/format.ts';
import type { ZuPruefenRow } from '../../../core/presenters/zu-pruefen.ts';
import { _, fmt } from '../i18n.ts';
import '../widgets/glossary-help.ts';
import type { BhGlossaryHelp } from '../widgets/glossary-help.ts';
import './next-row.ts';
import Template from './pruefen-detail.blp?template';
import { markup } from './util.ts';

export interface PruefenActions {
    step: (dir: 1 | -1) => void;
    reclassify: () => void;
    confirm: () => void;
    details: () => void;
    allTransactions: () => void;
}

export class BhPruefenDetail extends Gtk.Box {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhPruefenDetail',
                Template,
                InternalChildren: [
                    'handled',
                    'handled_row',
                    'booking',
                    'amount',
                    'purpose',
                    'refund',
                    'reason',
                    'review_help',
                    'guessed',
                    'guess_help',
                    'unknown',
                    'actions',
                    'confirm',
                    'all_done',
                ],
            },
            this,
        );
    }

    declare private _handled: Adw.PreferencesGroup;
    declare private _handled_row: Adw.ActionRow;
    declare private _booking: Adw.PreferencesGroup;
    declare private _amount: Gtk.Label;
    declare private _purpose: Adw.ActionRow;
    declare private _refund: Adw.Bin;
    declare private _reason: Adw.PreferencesGroup;
    declare private _review_help: BhGlossaryHelp;
    declare private _guessed: Adw.ActionRow;
    declare private _guess_help: BhGlossaryHelp;
    declare private _unknown: Adw.ActionRow;
    declare private _actions: Gtk.Box;
    declare private _confirm: Gtk.Button;
    declare private _all_done: Adw.StatusPage;
    private answers!: PruefenActions;

    /** Where the answers go; set once by the view. */
    listen(answers: PruefenActions): void {
        this.answers = answers;
    }

    /** Show an open transaction. `refund` asks whether it belongs to another payment, in place of confirming. */
    showOpen(item: ZuPruefenRow, refund: Gtk.Widget | null): void {
        const unknown = item.grund === 'unklassifiziert';
        this.arrange({ booking: true, reason: refund == null, actions: true, refund });
        this.fillBooking(item);
        this._review_help.explain('zu-pruefen');
        this._guess_help.explain('auffangregel');
        this._unknown.set_visible(unknown);
        this._guessed.set_visible(!unknown);
        this._guessed.set_title(item.category);
        this._guessed.set_subtitle(
            fmt(_('{origin} — only a guess, not recognised by the counterparty'), { origin: item.herkunft }),
        );
        this._confirm.set_visible(refund == null);
        this._confirm.set_sensitive(item.grund === 'auffangregel');
        this._confirm.set_tooltip_text(unknown ? _('Without a category there is nothing to confirm') : null);
    }

    /** Show a transaction that was handled already, and what was done with it. */
    showHandled(item: ZuPruefenRow, what: string): void {
        this.arrange({ handled: true, booking: true });
        this._handled_row.set_subtitle(what);
        this.fillBooking(item);
    }

    showAllDone(words: string): void {
        this.arrange({ allDone: true });
        this._all_done.set_description(markup(words));
    }

    /** No second press while the first one is written. */
    setBusy(on: boolean): void {
        this._actions.set_sensitive(!on);
    }

    private arrange(parts: {
        handled?: boolean;
        booking?: boolean;
        reason?: boolean;
        actions?: boolean;
        allDone?: boolean;
        refund?: Gtk.Widget | null;
    }): void {
        this._handled.set_visible(parts.handled ?? false);
        this._booking.set_visible(parts.booking ?? false);
        this._refund.set_child(parts.refund ?? null);
        this._refund.set_visible(parts.refund != null);
        this._reason.set_visible(parts.reason ?? false);
        this._actions.set_visible(parts.actions ?? false);
        this._all_done.set_visible(parts.allDone ?? false);
    }

    private fillBooking(item: ZuPruefenRow): void {
        this._booking.set_title(markup(item.counterparty?.trim() || '—'));
        this._booking.set_description(markup([deDate(item.bookingDate), item.account].filter(Boolean).join('  ·  ')));
        this._amount.set_label(eur(item.amount));
        this._amount.set_css_classes(['numeric', 'heading', item.amount < 0 ? 'error' : 'success']);
        this._purpose.set_visible(Boolean(item.purpose));
        this._purpose.set_subtitle(item.purpose ?? '');
    }

    private _onPrevious(): void {
        this.answers.step(-1);
    }

    private _onNext(): void {
        this.answers.step(1);
    }

    private _onReclassify(): void {
        this.answers.reclassify();
    }

    private _onConfirm(): void {
        this.answers.confirm();
    }

    private _onDetails(): void {
        this.answers.details();
    }

    private _onAllTransactions(): void {
        this.answers.allTransactions();
    }
}
