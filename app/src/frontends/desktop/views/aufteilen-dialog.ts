/**
 * „Aufteilen" (Idee 13, Splitbuchung) — split one booking into parts with their own amount, category
 * and VAT rate. One row per part; the remainder row has no entry and shows what is left, recomputed
 * on every keystroke. Saving validates in the core (`berechneTeile`), and a booking in an already
 * filed period asks for confirmation first — the core writes nothing without it.
 *
 * `aufteilungAufheben` is the undo used by the booking detail and the Herleitung: a confirmation that
 * says what applies afterwards, plus the same filed-period guard.
 */

import Adw from '@girs/adw-1';
import type Gtk from '@girs/gtk-4.0';
import GObject from '@girs/gobject-2.0';

import { bewirtungsTeile, restBetrag } from '../../../core/elster/splitbuchung.ts';
import type { AufteilungAnsicht } from '../../../core/presenters/aufteilung.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import {
    berechneTeile,
    doppelzaehlungHinweis,
    PRIVAT_KATEGORIE,
    type TeilEingabe,
} from '../../../core/elster/splitbuchung.ts';
import { fmtDe, round2 } from '../../../core/lib/money.ts';
import { appSession } from '../data/session.ts';
import { reads } from '../read/index.ts';
import type { AppEntity } from '../entities.ts';
import { showToast } from '../toast.ts';
import { confirmDialog, errorDialog } from './dialogs.ts';
import { markup } from './util.ts';
import '../widgets/glossary-help.ts';
import type { BhGlossaryHelp } from '../widgets/glossary-help.ts';
import { _, _n, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import { phoneRowActions, phoneSizeDialog } from '../widgets/responsive.ts';
import { BhAufteilenTeilRow } from './aufteilen-teil-row.ts';
import Template from './aufteilen-dialog.blp?template';

/** The filed-period confirmation; resolves true when the owner wants to go ahead anyway. */
function trotzAbgabeFragen(parent: Gtk.Widget, warnung: string, confirmLabel: string): Promise<boolean> {
    return confirmDialog(parent, {
        heading: _('Period already filed'),
        body: warnung,
        confirmLabel,
        destructive: true,
    });
}

/**
 * „Aufteilung aufheben": confirm (with „Danach gilt wieder: …"), then remove — asking once more when
 * the period is filed. `onDone` runs after a removal.
 */
export async function aufteilungAufheben(
    parent: Gtk.Widget,
    entity: AppEntity,
    year: number,
    txId: string,
    danach: string | null,
    onDone: () => void,
): Promise<void> {
    const ok = await confirmDialog(parent, {
        heading: _('Remove split?'),
        body: `${_('The parts are deleted, the transaction counts as a whole again.')} ${danach ?? ''}`.trim(),
        confirmLabel: _('Remove split'),
        destructive: true,
    });
    if (!ok) return;
    try {
        const opts = { origin: 'desktop' as const, context: { extra: { session: appSession() } } };
        let r = (await runAction('unassign_split', { entityId: entity.id, year, transactionId: txId }, opts)) as {
            ok: boolean;
            bestaetigungNoetig?: boolean;
            warnung?: string;
        };
        if (!r.ok && r.bestaetigungNoetig) {
            if (!(await trotzAbgabeFragen(parent, r.warnung ?? '', _('Remove anyway')))) return;
            r = (await runAction(
                'unassign_split',
                { entityId: entity.id, year, transactionId: txId, despiteFiling: true },
                opts,
            )) as { ok: boolean };
        }
        appSession().invalidate(entity.id, year);
        showToast(_('Split removed'));
        onDone();
    } catch (err) {
        void errorDialog(parent, _('Could not remove'), errorText(err));
    }
}

export class BhAufteilenDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhAufteilenDialog',
                Template,
                InternalChildren: [
                    'save',
                    'stack',
                    'split_help',
                    'amount_row',
                    'amount',
                    'filed',
                    'locked',
                    'parts',
                    'part_actions',
                    'hint',
                ],
            },
            this,
        );
    }

    declare private _save: Gtk.Button;
    declare private _stack: Gtk.Stack;
    declare private _split_help: BhGlossaryHelp;
    declare private _amount_row: Adw.ActionRow;
    declare private _amount: Gtk.Label;
    declare private _filed: Adw.ActionRow;
    declare private _locked: Adw.ActionRow;
    declare private _parts: Adw.PreferencesGroup;
    declare private _part_actions: Adw.WrapBox;
    declare private _hint: Gtk.Label;

    private zeilen: BhAufteilenTeilRow[] = [];
    private ansicht: AufteilungAnsicht | null = null;

    constructor(
        private readonly entity: AppEntity,
        private readonly year: number,
        private readonly txId: string,
        private readonly done: () => void,
        narrowSource?: Gtk.Widget,
    ) {
        super();
        this._split_help.explain('splitbuchung');
        phoneSizeDialog(this, 600, narrowSource ?? this);
        phoneRowActions(this._part_actions, () => {}, narrowSource ?? this);

        reads
            .aufteilung(entity, year, txId)
            .then((a) => {
                this.ansicht = a;
                this.fill(a);
                this._stack.set_visible_child_name('content');
            })
            .catch((err) => {
                void errorDialog(this, _('Split'), errorText(err));
                this.close();
            });
    }

    private fill(a: AufteilungAnsicht): void {
        // markup-ok: a date
        this._amount_row.set_subtitle(a.bookingDate.split('-').reverse().join('.'));
        this._amount.set_label(`${fmtDe(a.amount)} €`);
        this._filed.set_visible(a.abgaben.length > 0);
        this._filed.set_subtitle(
            markup(fmt(_('{periods} — saving asks once more.'), { periods: a.abgaben.map((x) => x.label).join(', ') })),
        );
        this._locked.set_visible(Boolean(a.gesperrt));
        this._locked.set_subtitle(markup(a.gesperrt ?? ''));
        this._parts.set_sensitive(!a.gesperrt);
        this.setTeile(
            a.teile
                ? a.teile.map((t) => ({
                      category: t.category,
                      betrag: t.rest ? null : t.betrag,
                      vatRate: t.vatRate,
                      rest: t.rest,
                  }))
                : [
                      // Half and half as the starting point: one amount to correct, the rest follows.
                      { category: a.kategorieOhne, betrag: round2(Math.abs(a.amount) / 2), vatRate: a.belegSatz },
                      { category: PRIVAT_KATEGORIE, rest: true, vatRate: a.belegSatz },
                  ],
        );
    }

    private _onBusinessMeals(): void {
        const a = this.ansicht;
        if (a) this.setTeile(bewirtungsTeile(a.amount, a.belegSatz ?? 0.19));
    }

    private _onAddPart(): void {
        const a = this.ansicht;
        if (!a) return;
        const eingaben = this.eingaben();
        const rest = eingaben.pop()!;
        this.setTeile([...eingaben, { category: a.kategorieOhne, betrag: null, vatRate: a.belegSatz }, rest]);
    }

    /** Rebuild the part rows; the LAST row (or the one flagged) is the remainder. */
    private setTeile(eingaben: TeilEingabe[]): void {
        const a = this.ansicht!;
        for (const row of this.zeilen) this._parts.remove(row);
        let restIndex = eingaben.findIndex((t) => t.rest);
        if (restIndex < 0) restIndex = eingaben.length - 1;
        // Keep the remainder at the bottom: it is what the other rows leave.
        const ordered = [...eingaben.filter((_, i) => i !== restIndex), { ...eingaben[restIndex], rest: true }];
        this.zeilen = ordered.map((teil, i) => {
            const row = new BhAufteilenTeilRow(a);
            row.fill(i + 1, teil, a.belegSatz ?? 0.19, ordered.length > 2);
            row.onChanged = () => this.pruefen();
            row.onRemove = () => this.setTeile(this.eingaben().filter((_, j) => j !== i));
            this._parts.add(row);
            return row;
        });
        this.pruefen();
    }

    private eingaben(): TeilEingabe[] {
        return this.zeilen.map((row) => row.teil);
    }

    /** Live: the remainder, the validation sentence and the double-count note. */
    private pruefen(): void {
        const a = this.ansicht;
        if (!a || this.zeilen.length === 0) return;
        const eingaben = this.eingaben();
        this.zeilen[this.zeilen.length - 1].showRemainder(restBetrag(a.amount, eingaben, eingaben.length - 1));
        let fehler: string | null = null;
        let hinweis: string | null = null;
        try {
            const teile = berechneTeile(a.amount, eingaben);
            hinweis = doppelzaehlungHinweis(teile, a.privatanteile);
        } catch (err) {
            fehler = errorText(err);
        }
        this._save.set_sensitive(!fehler && !a.gesperrt);
        const text = fehler ?? hinweis;
        this._hint.set_label(text ?? '');
        this._hint.set_css_classes(['caption', ...(fehler ? ['error'] : hinweis ? ['warning'] : [])]);
        this._hint.set_visible(Boolean(text));
    }

    private async _onSave(): Promise<void> {
        const eingaben = this.eingaben();
        try {
            const opts = { origin: 'desktop' as const, context: { extra: { session: appSession() } } };
            const input = { entityId: this.entity.id, year: this.year, transactionId: this.txId, parts: eingaben };
            let r = (await runAction('save_split', input, opts)) as {
                ok: boolean;
                teile?: unknown[];
                bestaetigungNoetig?: boolean;
                warnung?: string;
            };
            if (!r.ok) {
                if (!(await trotzAbgabeFragen(this, r.warnung ?? '', _('Split anyway')))) return;
                r = (await runAction('save_split', { ...input, despiteFiling: true }, opts)) as {
                    ok: boolean;
                    teile?: unknown[];
                };
            }
            if (!r.ok) return;
            appSession().invalidate(this.entity.id, this.year);
            const teile = r.teile ?? [];
            showToast(fmt(_n('Split into {n} part', 'Split into {n} parts', teile.length), { n: teile.length }));
            this.close();
            this.done();
        } catch (err) {
            void errorDialog(this, _('Could not split'), errorText(err));
        }
    }
}
