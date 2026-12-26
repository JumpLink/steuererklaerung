/**
 * <BhBuchungDetailInhalt> — one booking behind a figure: what it is, its receipt, what its category rests
 * on, and the decisions a person can take about it. It decides nothing itself; {@link BuchungDetailAktionen}
 * stores a decision and leaves the page.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { FigureProvenance, FigureRow } from '../../../core/actions/elster/explain.ts';
import { herkunftText, istAufteilung, istErstattung, wasGiltDanach } from '../../../core/elster/zu-pruefen.ts';
import { deDate, deDateTime, eur } from '../../../core/lib/format.ts';
import type {
    ClassificationDecisionInput,
    ClassificationRecord,
    DecisionLogEntry,
    DocMeta,
} from '../data/decisions.ts';
import { _, _p, fmt } from '../i18n.ts';
import { phoneDialogScroller } from '../widgets/responsive.ts';
import { BhAmountRow } from './amount-row.ts';
import Template from './buchung-detail-inhalt.blp?template';
import { showNote } from './herleitung-row.ts';
import { herkunftNote } from './herkunft-note.ts';
import { BhTextRow } from './text-row.ts';
import { currentOperator } from './util.ts';
import './wert-row.ts';
import type { BhWertRow } from './wert-row.ts';

/** What the page shows beside the booking itself. */
export interface BuchungDetail {
    categories: string[];
    decision: ClassificationRecord | null;
    log: DecisionLogEntry[];
    docMeta: DocMeta | null;
}

export interface BuchungDetailAktionen {
    decide(input: ClassificationDecisionInput): void;
    /** Undo what a person decided; `then` says what applies afterwards. */
    takeBack(then: string): void;
}

type Split = NonNullable<FigureProvenance['aufteilung']>;

export class BhBuchungDetailInhalt extends Adw.Bin {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhBuchungDetailInhalt',
                Template,
                InternalChildren: [
                    'scroller',
                    'date',
                    'counterparty',
                    'purpose',
                    'amount',
                    'net',
                    'category',
                    'category_note',
                    'source',
                    'split',
                    'no_receipt',
                    'receipt',
                    'ai_note',
                    'new_category',
                    'categories',
                    'take_back',
                    'take_back_button',
                    'reason',
                    'log',
                    'no_decision',
                ],
            },
            this,
        );
    }

    declare private _scroller: Gtk.ScrolledWindow;
    declare private _date: BhWertRow;
    declare private _counterparty: BhWertRow;
    declare private _purpose: BhWertRow;
    declare private _amount: BhAmountRow;
    declare private _net: BhAmountRow;
    declare private _category: Adw.ActionRow;
    declare private _category_note: Gtk.Label;
    declare private _source: BhWertRow;
    declare private _split: Adw.PreferencesGroup;
    declare private _no_receipt: Adw.ActionRow;
    declare private _receipt: Adw.ActionRow;
    declare private _ai_note: Adw.ActionRow;
    declare private _new_category: Adw.ComboRow;
    declare private _categories: Gtk.StringList;
    declare private _take_back: Adw.ActionRow;
    declare private _take_back_button: Gtk.Button;
    declare private _reason: Adw.EntryRow;
    declare private _log: Adw.PreferencesGroup;
    declare private _no_decision: Adw.ActionRow;

    constructor(
        narrowSource: Gtk.Widget,
        private readonly booking: FigureRow,
        private readonly detail: BuchungDetail,
        private readonly actions: BuchungDetailAktionen,
    ) {
        super();
        phoneDialogScroller(this._scroller, narrowSource);
        this.showBooking();
        if (booking.provenance.aufteilung) this.showSplit(booking.provenance.aufteilung);
        this.showReceipt();
        this.showCategories();
        this.showTakeBack();
        this._reason.set_text(detail.decision?.note ?? booking.provenance.note ?? '');
        this._no_decision.set_visible(detail.log.length === 0);
        for (const entry of [...detail.log].reverse())
            this._log.add(new BhTextRow(decisionText(entry), decisionFrom(entry)));
    }

    private showBooking(): void {
        const { booking: row } = this;
        this._date.value = deDate(row.date);
        this._counterparty.value = row.counterparty || '—';
        this._purpose.value = row.purpose;
        this._amount.fill({}, eur(row.amount));
        this._net.fill({}, eur(row.net));
        this._net.set_visible(Math.abs(row.net - row.amount) > 0.005);
        this._category.set_subtitle(row.category);
        showNote(this._category_note, herkunftNote(row.provenance));
        this._source.value = herkunftText(row.provenance);
    }

    /** Every part of the booking; the one this figure counts is marked. */
    private showSplit({ teile, teilNr }: Split): void {
        this._split.set_visible(true);
        for (const part of teile) {
            // Each flag is a phrase of its own: a translator cannot place a sub-clause through a placeholder.
            const title = [
                fmt(_('Part {n}'), { n: part.nr }),
                part.rest && _('remainder'),
                part.nr === teilNr && _('this figure'),
            ];
            const subtitle = [
                part.category,
                fmt(_('{rate} %'), { rate: Math.round(part.vatRate * 100) }),
                !part.betrieblich && _('private, no input tax'),
            ];
            const words = { title: title.filter(Boolean).join(' · '), subtitle: subtitle.filter(Boolean).join(' · ') };
            this._split.add(new BhAmountRow().fill(words, eur(part.betrag)));
        }
    }

    private showReceipt(): void {
        const { documentId } = this.booking.provenance;
        const { docMeta } = this.detail;
        if (documentId == null) return;
        this._no_receipt.set_visible(false);
        this._receipt.set_visible(true);
        this._receipt.set_title(docMeta?.correspondent || fmt(_('Receipt #{id}'), { id: documentId }));
        this._receipt.set_subtitle(docMeta?.title || `#${documentId}`);
        this._ai_note.set_visible(Boolean(docMeta?.aiNote));
        this._ai_note.set_subtitle(docMeta?.aiNote ?? '');
    }

    private showCategories(): void {
        const { category } = this.booking;
        const { categories } = this.detail;
        const options = categories.includes(category) ? categories : [category, ...categories];
        this._categories.splice(0, 0, options);
        this._new_category.set_selected(options.indexOf(category));
        this._new_category.connect('notify::selected', () => {
            const chosen = options[this._new_category.get_selected()];
            if (chosen && chosen !== category) this.decide({ category: chosen, decidedBy: currentOperator() });
        });
    }

    private showTakeBack(): void {
        const { provenance } = this.booking;
        const then = wasGiltDanach(provenance);
        if (!then) return;
        let words = { title: _('Take back transfer'), button: _('Take back') };
        if (istAufteilung(provenance)) words = { title: _('Remove split'), button: _p('split', 'Remove') };
        else if (istErstattung(provenance)) words = { title: _p('refund', 'Unlink'), button: _p('button', 'Unlink') };
        this._take_back.set_visible(true);
        this._take_back.set_title(words.title);
        this._take_back.set_subtitle(then);
        this._take_back_button.set_label(words.button);
    }

    private decide(input: Omit<ClassificationDecisionInput, 'transactionId'>): void {
        this.actions.decide({ transactionId: this.booking.transactionId, ...input });
    }

    private _onAcceptNote(): void {
        const { documentId } = this.booking.provenance;
        const aiNote = this.detail.docMeta?.aiNote;
        if (documentId == null || !aiNote) return;
        this.decide({ aiNoteAccepted: true, aiNote, documentId, decidedBy: currentOperator() });
    }

    private _onReason(): void {
        this.decide({ note: this._reason.get_text().trim() });
    }

    private _onTakeBack(): void {
        const then = wasGiltDanach(this.booking.provenance);
        if (then) this.actions.takeBack(then);
    }
}

function decisionText({ action, detail }: DecisionLogEntry): string {
    const { category, previousCategory, note, aiNoteAccepted } = texts(detail);
    if (action === 'classification.remove') {
        return previousCategory
            ? fmt(_('Transfer «{category}» taken back'), { category: previousCategory })
            : _('Reset');
    }
    const parts = [
        category &&
            (previousCategory && previousCategory !== category
                ? `«${previousCategory}» → «${category}»`
                : fmt(_('Category «{category}»'), { category })),
        aiNoteAccepted === true && _('AI note applied'),
        note && fmt(_('Note: “{note}”'), { note }),
    ];
    return parts.filter(Boolean).join(' · ') || _('Decision');
}

function decisionFrom({ at, detail }: DecisionLogEntry): string {
    return [deDateTime(at), texts(detail).decidedBy].filter(Boolean).join(' · ');
}

/** The log keeps what was stored then, whatever shape it had; only texts are shown. */
function texts(detail: unknown) {
    const stored = detail && typeof detail === 'object' ? (detail as Record<string, unknown>) : {};
    const text = (key: string): string | null => (typeof stored[key] === 'string' ? stored[key] : null);
    return {
        category: text('category'),
        previousCategory: text('previousCategory'),
        note: text('note'),
        decidedBy: text('decidedBy'),
        aiNoteAccepted: stored.aiNoteAccepted,
    };
}
