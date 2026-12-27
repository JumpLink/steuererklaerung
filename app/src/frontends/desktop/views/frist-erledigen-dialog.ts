/**
 * Ticking a Frist off — recording that a declaration was submitted, or that a tax payment went out.
 *
 * The filing register is what stops the proactive Steuertermine layer from nagging: a period marked
 * eingereicht/bezahlt drops out of the list. It was CLI- and MCP-only, so from the app the Fristen
 * list could only be READ — and a list of deadlines you cannot tick off is a list you stop looking
 * at, which defeats the entire point of having it.
 *
 * The dialog sits ON the row it silences rather than in a separate register screen. That matters
 * for the Jahresformulare in particular: they are submitted BY HAND in Mein ELSTER, so the moment
 * the user has something to record is the moment they are looking at the deadline, holding a
 * Transferticket.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type { FilingInput } from '@steuererklaerung/store/model';

import { runAction } from '../../../core/commands/catalog/run.ts';
import { parseGermanInput } from '../../../core/lib/parsing.ts';
import Template from './frist-erledigen-dialog.blp?template';
import { markup } from './util.ts';
import { _, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';

/** Which half of the obligation is being recorded. */
export type FristAction = 'filed' | 'paid';

export interface FristTarget {
    /** Register entity id (the ledger id the Fristen layers report). */
    entityId: string;
    /** Filing kind: ustva | ust-jahr | gewst | est | feststellung | sonstige. */
    kind: string;
    /** Period label, e.g. `2026-Q2` or `2025`. */
    period: string;
    /** What the row says, for the dialog heading. */
    label: string;
    /** Pre-fill for the amount, when the row knows one. */
    amount?: number | null;
}

export type FristResult = (message: string, changed: boolean) => void;

/** `1.234,56` and `1234.56`; empty is "not stated". */
function parseAmount(text: string): number | null | undefined {
    if (text.trim() === '') return null;
    return parseGermanInput(text) ?? undefined; // undefined = unparseable
}

export class BhFristErledigenDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhFristErledigenDialog',
                Template,
                InternalChildren: ['deadline', 'date', 'amount', 'reference', 'note', 'banner'],
            },
            this,
        );
    }

    declare private _deadline: Adw.PreferencesGroup;
    declare private _date: Adw.EntryRow;
    declare private _amount: Adw.EntryRow;
    declare private _reference: Adw.EntryRow;
    declare private _note: Adw.EntryRow;
    declare private _banner: Adw.Banner;

    private readonly target: FristTarget;
    private readonly action: FristAction;
    private readonly done: FristResult;

    constructor(target: FristTarget, action: FristAction, done: FristResult) {
        super();
        this.target = target;
        this.action = action;
        this.done = done;
        this.applyWords(action === 'filed');
        this._deadline.set_title(markup(target.label));
        this._date.set_text(new Date().toISOString().slice(0, 10));
        if (target.amount != null) this._amount.set_text(target.amount.toFixed(2).replace('.', ','));
    }

    /** The same fields for both halves, each with the words of its half. */
    private applyWords(filed: boolean): void {
        this.set_title(filed ? _('Record as filed') : _('Record as paid'));
        this._deadline.set_description(
            filed
                ? _(
                      'The annual forms are filed by hand in Mein ELSTER — this only records that it happened, so the date stops nagging.',
                  )
                : _('Once the payment is recorded, the item leaves the open tax payments.'),
        );
        this._date.set_title(filed ? _('Filed on (YYYY-MM-DD)') : _('Paid on (YYYY-MM-DD)'));
        this._amount.set_title(filed ? _('Declared amount') : _('Amount paid'));
        this._reference.set_title(filed ? _('Transfer ticket') : _('Payment receipt'));
    }

    private async _onSave(): Promise<void> {
        const date = (this._date.get_text() ?? '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            this.warn(_('The date must be in the format YYYY-MM-DD.'));
            return;
        }
        const amount = parseAmount(this._amount.get_text() ?? '');
        if (amount === undefined) {
            this.warn(_('The amount is not a number — please check (comma as the decimal separator).'));
            return;
        }

        const filed = this.action === 'filed';
        const reference = (this._reference.get_text() ?? '').trim();
        const note = (this._note.get_text() ?? '').trim();
        // The reference belongs in the note rather than in a field of its own: the register has no
        // column for it, and inventing one would be a schema change for a string nobody queries.
        const combined = [
            reference
                ? fmt(filed ? _('Transfer ticket: {reference}') : _('Receipt: {reference}'), { reference })
                : null,
            note || null,
        ]
            .filter(Boolean)
            .join(' · ');

        try {
            const filing: FilingInput = {
                entityId: this.target.entityId,
                kind: this.target.kind,
                period: this.target.period,
                // Only the half being recorded. recordFiling MERGES, so filing a period and paying
                // it later are two writes to one entry, and neither erases the other.
                ...(filed ? { filedAt: date, declaredAmount: amount } : { paidAt: date, amount }),
                ...(combined ? { note: combined } : {}),
            };
            await runAction('record_filing', filing, { origin: 'desktop' });
            this.done(filed ? _('Recorded as filed') : _('Recorded as paid'), true);
            this.close();
        } catch (err) {
            this.warn(fmt(_('Could not record: {error}'), { error: errorText(err) }));
        }
    }

    private warn(message: string): void {
        this._banner.set_title(markup(message));
        this._banner.set_revealed(true);
    }
}
