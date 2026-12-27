/**
 * <BhBelegLinkDialog> — attach a receipt to an unlinked expense from the "Offene Belege" worklist.
 *
 * Given one gap booking (a Vorsteuer expense with no linked invoice) it presents the heuristically
 * ranked candidate documents (core scorer → reads.linkCandidates), each row showing amount · date ·
 * correspondent, the German match reasons and a confidence badge. Tapping a candidate writes the link
 * through the entity's DMS provider (the field the reconciliation reads), toasts, closes, and asks the
 * caller to reload so the booking leaves "offen". Errors surface in an errorDialog; nothing crashes.
 *
 * An Adw.Dialog with the shared loading/error/content Stack idiom (mirrors the invoice detail dialog).
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { LinkCandidate } from '../../../core/lib/transactions/link-candidates.ts';
import { linkDocument } from '../data/link-candidates.ts';
import { reads } from '../read/index.ts';
import type { DmsDocument } from '../../../core/presenters/belege.ts';
import type { BelegGapRow } from '../../../core/presenters/belege.ts';
import type { AppEntity } from '../entities.ts';
import { deDate, eur } from '../../../core/lib/format.ts';
import { errorDialog } from './dialogs.ts';
import { showToast } from '../toast.ts';
import { LoadToken, loadIntoStack, markup } from './util.ts';
import Template from './beleg-link-dialog.blp?template';
import { BhBelegTrefferRow, type BelegTreffer } from './beleg-treffer-row.ts';
import { phoneDialogScroller, phoneSizeDialog } from '../widgets/responsive.ts';
import { _, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';

/** More search hits than this do not help anybody choose. */
const MAX_HITS = 12;

export class BhBelegLinkDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhBelegLinkDialog',
                Template,
                InternalChildren: [
                    'stack',
                    'error_page',
                    'scroller',
                    'booking',
                    'booking_vat',
                    'candidates',
                    'no_candidate',
                    'hits',
                    'search',
                    'no_hit',
                    'search_failed',
                ],
            },
            this,
        );
    }

    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _scroller: Gtk.ScrolledWindow;
    declare private _booking: Adw.ActionRow;
    declare private _booking_vat: Gtk.Label;
    declare private _candidates: Adw.PreferencesGroup;
    declare private _no_candidate: Adw.ActionRow;
    declare private _hits: Adw.PreferencesGroup;
    declare private _search: Adw.EntryRow;
    declare private _no_hit: Adw.ActionRow;
    declare private _search_failed: Adw.ActionRow;

    private readonly token = new LoadToken();
    private entity!: AppEntity;
    private booking!: BelegGapRow;
    /** Called after a successful link so the worklist reloads (the item leaves "offen"). */
    onLinked: (() => void) | null = null;
    private candidateRows: BhBelegTrefferRow[] = [];
    private hitRows: BhBelegTrefferRow[] = [];
    private searchToken = 0;

    /** Present the picker for one gap booking on `parent` and load its candidates. */
    openOver(parent: Gtk.Widget, entity: AppEntity, row: BelegGapRow): void {
        this.entity = entity;
        this.booking = row;
        this.showBooking(row);
        phoneSizeDialog(this, 600, parent);
        phoneDialogScroller(this._scroller, parent);
        this.present(parent);
        this.reload();
    }

    private reload(): void {
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('Could not determine receipt candidates'),
            load: () => reads.linkCandidates(this.entity.id, { transactionId: this.booking.id }),
            fill: (cands) => this.showCandidates(cands),
        });
    }

    /** The expense we are attaching a receipt to. */
    private showBooking(r: BelegGapRow): void {
        const sub = [deDate(r.bookingDate), fmt(_('net {amount}'), { amount: eur(Math.abs(r.net)) })];
        if (r.purpose && r.counterparty) sub.push(r.purpose.trim());
        this._booking.set_title(markup(r.counterparty?.trim() || r.purpose?.trim() || '—'));
        this._booking.set_subtitle(markup(sub.join('  ·  ')));
        this._booking_vat.set_label(eur(Math.abs(r.vat)));
    }

    /** The ranked candidate receipts, each with its reasons. */
    private showCandidates(cands: LinkCandidate[]): void {
        for (const row of this.candidateRows) this._candidates.remove(row);
        this._no_candidate.set_visible(cands.length === 0);
        this.candidateRows = cands.map((c) =>
            this.pickRow(c.documentId, {
                title:
                    c.title?.trim() || c.counterparty?.trim() || fmt(_('Receipt #{id}'), { id: String(c.documentId) }),
                subtitle: [deDate(c.date), ...c.reasons].join('  ·  '),
                amount: c.amount,
                score: c.score,
            }),
        );
        for (const row of this.candidateRows) {
            row.set_subtitle_lines(0);
            this._candidates.add(row);
        }
    }

    /**
     * The free-text escape hatch.
     *
     * The ranked list above is a heuristic over a ±92-day window; when it comes up empty the user
     * is the one who knows which receipt it is. Results are rebuilt per keystroke behind a token, so
     * a slow provider (Paperless) cannot let an older query overwrite a newer one's results.
     */
    private _onSearch(): void {
        const query = (this._search.get_text() ?? '').trim();
        const token = ++this.searchToken;
        this.clearHits();
        if (query.length < 2) return; // one character matches nearly everything
        void reads
            .linkableDocuments(this.entity.id, query)
            .then((docs) => {
                if (token === this.searchToken) this.showHits(docs); // else a newer query already ran
            })
            .catch((err) => {
                if (token !== this.searchToken) return;
                this._search_failed.set_subtitle(markup(errorText(err)));
                this._search_failed.set_visible(true);
            });
    }

    private clearHits(): void {
        for (const row of this.hitRows) this._hits.remove(row);
        this.hitRows = [];
        this._no_hit.set_visible(false);
        this._search_failed.set_visible(false);
    }

    /** The receipts found. No score — this is the person's judgement, not the heuristic's. */
    private showHits(docs: DmsDocument[]): void {
        this._no_hit.set_visible(docs.length === 0);
        this.hitRows = docs.slice(0, MAX_HITS).map((d) =>
            this.pickRow(d.id, {
                title: d.title?.trim() || fmt(_('Receipt #{id}'), { id: d.id }),
                subtitle: [
                    d.correspondent,
                    d.created ? deDate(d.created) : null,
                    d.invoiceNumber ? fmt(_('No. {number}'), { number: d.invoiceNumber }) : null,
                ]
                    .filter(Boolean)
                    .join('  ·  '),
                amount: d.gross ?? d.net,
            }),
        );
        for (const row of this.hitRows) this._hits.add(row);
    }

    private pickRow(documentId: string | null | undefined, treffer: BelegTreffer): BhBelegTrefferRow {
        const row = new BhBelegTrefferRow(treffer);
        row.connect('activated', () => {
            if (documentId) void this.commit(documentId);
        });
        return row;
    }

    /** Write the link, toast, close and let the worklist reload. Never crashes the app. */
    private async commit(documentId: string): Promise<void> {
        try {
            await linkDocument(this.entity, documentId, this.booking.id);
            showToast(_('Receipt linked'));
            this.close();
            this.onLinked?.();
        } catch (err) {
            await errorDialog(this, _('Linking failed'), errorText(err));
        }
    }
}
