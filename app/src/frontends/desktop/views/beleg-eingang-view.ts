/**
 * <BhBelegEingangView> — the receipts that wait for a booking, one after the other.
 *
 * On the left the queue, newest first, with how far this session got; on the right the current receipt, the
 * bookings it may belong to and its category. A receipt is linked first and classified then: without a booking
 * nothing can be confirmed. Confirming writes through the core action (link, decision, mark in Paperless), goes
 * on to the next receipt and offers to undo instead of asking first. Confirmed receipts stay in the list until
 * the next reload.
 */

import Adw from '@girs/adw-1';
import Gdk from '@girs/gdk-4.0';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { impliedRate } from '../../../core/elster/euer-transactions.ts';
import { isConfidentPair } from '../../../core/lib/transactions/auto-link.ts';
import { neueBelegeAusMailZaehlen, neueBelegeSatz } from '../../../core/mail-eingang/herkunft.ts';
import { nextOpenId, reviewProgressLabel, stepOpenId, type DmsDocument } from '../../../core/presenters/belege.ts';
import { confirmBeleg, undoConfirmBeleg, type BelegConfirmUndo } from '../data/beleg-review.ts';
import type { LinkCandidate } from '../../../core/lib/transactions/link-candidates.ts';
import { reads } from '../read/index.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { navigateTo } from '../nav.ts';
import { showToast, showUndoToast } from '../toast.ts';
import type { ViewToggleAction } from '../view.ts';
import { headerActionsChanged } from '../widgets/header-actions.ts';
import { onNarrow } from '../widgets/narrow.ts';
import { receiptInboxPhoneLayout, type ReceiptInboxLayout } from '../widgets/phone-rules.ts';
import './beleg-angaben-group.ts';
import type { BhBelegAngabenGroup } from './beleg-angaben-group.ts';
import { BhBelegEingangRow } from './beleg-eingang-row.ts';
import Template from './beleg-eingang-view.blp?template';
import { BhBuchungTrefferRow } from './buchung-treffer-row.ts';
import { errorDialog } from './dialogs.ts';
import { LongList } from './long-list.ts';
import { GroupRows, LoadToken, loadIntoStack, markup } from './util.ts';

/** What the search for bookings gave: bookings, or why it failed. */
type Search = { found: LinkCandidate[] } | { error: string };

/** What a person entered for a receipt; it stays while they look at others. */
interface Edit {
    /** 0 keeps the suggestion of the AI. */
    category: number;
    reason: string;
}

export class BhBelegEingangView extends Adw.Bin {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhBelegEingangView',
                Template,
                InternalChildren: [
                    'stack',
                    'error_page',
                    'progress_label',
                    'progress_bar',
                    'list_box',
                    'split_view',
                    'note_group',
                    'ai_note',
                    'confirmed',
                    'receipt',
                    'matches',
                    'searching',
                    'search_failed',
                    'no_match',
                    'form',
                    'category',
                    'reason',
                    'inline_actions',
                    'confirm_button',
                    'undo_button',
                    'all_done',
                    'to_transactions',
                    'action_bar',
                ],
            },
            this,
        );
    }

    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _progress_label: Gtk.Label;
    declare private _progress_bar: Gtk.ProgressBar;
    declare private _list_box: Gtk.ListBox;
    declare private _split_view: Adw.OverlaySplitView;
    declare private _note_group: Adw.PreferencesGroup;
    declare private _ai_note: Adw.ActionRow;
    declare private _confirmed: Adw.PreferencesGroup;
    declare private _receipt: BhBelegAngabenGroup;
    declare private _matches: Adw.PreferencesGroup;
    declare private _searching: Adw.ActionRow;
    declare private _search_failed: Adw.ActionRow;
    declare private _no_match: Adw.ActionRow;
    declare private _form: Adw.PreferencesGroup;
    declare private _category: Adw.ComboRow;
    declare private _reason: Adw.EntryRow;
    declare private _inline_actions: Gtk.Box;
    declare private _confirm_button: Gtk.Button;
    declare private _undo_button: Gtk.Button;
    declare private _all_done: Adw.StatusPage;
    declare private _to_transactions: Gtk.Button;
    declare private _action_bar: Gtk.ActionBar;

    private readonly token = new LoadToken();
    /** Dropped with every other receipt, so that a late search does not fill the wrong one. */
    private readonly detailToken = new LoadToken();
    private readonly matchRows: GroupRows;
    private entity?: AppEntity;
    private year = 0;
    private docs: DmsDocument[] = [];
    private kind: 'builtin' | 'paperless' = 'builtin';
    private categories: string[] = [];
    private currentId: string | null = null;
    private readonly listRows = new Map<string, BhBelegEingangRow>();
    private readonly queue = new LongList();
    /** Confirmed since the last load, with what it takes to undo that. */
    private readonly done = new Map<string, BelegConfirmUndo>();
    private readonly searches = new Map<string, Search>();
    private readonly chosenTx = new Map<string, string>();
    private readonly edits = new Map<string, Edit>();
    private busy = false;
    /** True while the view itself fills a field or selects a row. */
    private filling = false;
    private narrow = false;

    constructor() {
        super();
        this.matchRows = new GroupRows(this._matches);
        this._form.set_title(markup(_('Check & confirm')));
        onNarrow(this, (narrow) => {
            this.narrow = narrow;
            this.showActions();
        });
    }

    reload(entity: AppEntity, year: number): void {
        this.entity = entity;
        this.year = year;
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('Could not load the receipt inbox'),
            load: async () => ({
                data: await reads.belegEingang(entity, year),
                // Without categories a receipt can still be confirmed as the AI suggests.
                categories: await reads.euerCategories(entity, year).catch(() => []),
            }),
            fill: ({ data, categories }) => {
                this.docs = data.docs;
                this.kind = data.kind;
                this.done.clear();
                this.searches.clear();
                this.chosenTx.clear();
                this.edits.clear();
                this.fillCategories(categories);
                this.fillQueue();
                this.updateProgress();
                this.open(this.docs[0]?.id ?? null);
                if (process.env.STEUER_APP_DEBUG)
                    console.error(`[app] Beleg-Eingang ${year} ok: ${this.docs.length} offen`);
            },
        });
    }

    /** The queue in the header bar of the window, while the view has no room to show it beside the receipt. */
    headerToggle(): ViewToggleAction | undefined {
        if (!this.phoneLayout().showHeaderToggle) return undefined;
        return {
            label: _('Show the queue'),
            iconName: 'sidebar-show-symbolic',
            active: () => this._split_view.get_show_sidebar(),
            setActive: (value) => this._split_view.set_show_sidebar(value),
        };
    }

    private phoneLayout(): ReceiptInboxLayout {
        return receiptInboxPhoneLayout(this.narrow, this._split_view.get_collapsed());
    }

    private _onQueueMoved(): void {
        headerActionsChanged(this);
    }

    private fillWith(fill: () => void): void {
        this.filling = true;
        fill();
        this.filling = false;
    }

    // ---------- queue ----------

    private fillQueue(): void {
        this.fillWith(() => {
            this._list_box.remove_all();
            this.listRows.clear();
            this.queue.fill(
                this.docs,
                (doc) => {
                    const row = new BhBelegEingangRow(doc);
                    row.confirmed = this.done.has(doc.id);
                    this.listRows.set(doc.id, row);
                    return row;
                },
                (rows) => rows.forEach((row) => this._list_box.append(row)),
            );
        });
    }

    private updateProgress(): void {
        const total = this.docs.length;
        const done = this.done.size;
        const fromMail = neueBelegeAusMailZaehlen(this.docs.filter((d) => !this.done.has(d.id)));
        const progress = reviewProgressLabel(total, done);
        this._progress_label.set_label(fromMail > 0 ? `${progress}\n${neueBelegeSatz(fromMail)}` : progress);
        this._progress_bar.set_fraction(total > 0 ? done / total : 0);
    }

    private _onRowSelected(_list: Gtk.ListBox, row: Gtk.ListBoxRow | null): void {
        if (this.filling || !(row instanceof BhBelegEingangRow) || row.doc.id === this.currentId) return;
        this.openReceipt(row.doc.id);
    }

    /** Show a receipt and put the keyboard on its row, so that the arrows and Enter go on working. */
    private open(id: string | null): void {
        const row = id != null ? this.listRows.get(id) : undefined;
        this.fillWith(() => this._list_box.select_row(row ?? null));
        this.openReceipt(id);
        row?.grab_focus();
    }

    /** Go to the open receipt before or after this one, without confirming anything. */
    private step(dir: 1 | -1): void {
        const next = stepOpenId(this.docs, new Set(this.done.keys()), this.currentId, dir);
        if (next != null && next !== this.currentId) this.open(next);
    }

    private _onSkip(): void {
        this.step(1);
    }

    private _onKeyPressed(_controller: Gtk.EventControllerKey, keyval: number): boolean {
        if (this.docs.length === 0) return false;
        if (keyval === Gdk.KEY_Return || keyval === Gdk.KEY_KP_Enter) {
            void this._onConfirm();
            return true;
        }
        if (keyval !== Gdk.KEY_Left && keyval !== Gdk.KEY_Right) return false;
        // In a text the arrows move the cursor.
        const focus = (this.get_root() as Gtk.Window | null)?.get_focus();
        if (focus instanceof Gtk.Text || focus instanceof Gtk.TextView) return false;
        this.step(keyval === Gdk.KEY_Right ? 1 : -1);
        return true;
    }

    // ---------- the current receipt ----------

    private currentDoc(): DmsDocument | null {
        return this.docs.find((d) => d.id === this.currentId) ?? null;
    }

    private openReceipt(id: string | null): void {
        this.currentId = id;
        this.detailToken.next();
        const doc = this.currentDoc();
        const confirmed = doc !== null && this.done.has(doc.id);
        const open = doc !== null && !confirmed;
        this._note_group.set_visible(open);
        this._confirmed.set_visible(confirmed);
        this._undo_button.set_visible(confirmed);
        this._receipt.set_visible(doc !== null);
        this._matches.set_visible(open);
        if (!open) this._form.set_visible(false);
        this._all_done.set_visible(doc === null);
        if (!doc) this.fillAllDone();
        else if (this.entity) this._receipt.fill(this.entity, doc, this.kind);
        if (doc && open) {
            this._ai_note.set_title(doc.aiNote ? _('AI note') : _('Not matched to a transaction yet'));
            this._ai_note.set_subtitle(doc.aiNote || _('Choose the matching transaction, then confirm.'));
            this.fillForm(doc);
            this.showSearch(doc);
            if (!this.searches.has(doc.id)) void this.search(doc);
        }
        this.showActions();
    }

    private fillAllDone(): void {
        const nothingToDo = this.done.size === 0;
        this._all_done.set_title(nothingToDo ? _('All matched') : _('All checked'));
        this._all_done.set_description(
            nothingToDo
                ? fmt(_('Every receipt in {year} is matched to a transaction. New receipts appear here.'), {
                      year: this.year,
                  })
                : _(
                      'Every receipt in the inbox is confirmed and booked. New receipts from Paperless and the mail import appear here automatically.',
                  ),
        );
        this._to_transactions.set_visible(!nothingToDo);
    }

    private _onToTransactions(): void {
        navigateTo(this, 'transactions');
    }

    // ---------- the bookings it may belong to ----------

    private async search(doc: DmsDocument): Promise<void> {
        if (!this.entity) return;
        const token = this.detailToken.current;
        const search = await reads.linkCandidates(this.entity.id, { documentId: doc.id }).then(
            (found): Search => ({ found }),
            (err: unknown): Search => ({ error: errorText(err) }),
        );
        if (token !== this.detailToken.current) return;
        this.searches.set(doc.id, search);
        // Only a clear winner is chosen beforehand.
        if ('found' in search && !this.chosenTx.has(doc.id)) {
            const [best, second] = search.found;
            if (best?.transactionId && isConfidentPair(best, second)) this.chosenTx.set(doc.id, best.transactionId);
        }
        this.showSearch(doc);
        this.showActions();
    }

    private _onSearchAgain(): void {
        const doc = this.currentDoc();
        if (!doc) return;
        this.searches.delete(doc.id);
        this.openReceipt(doc.id);
    }

    private showSearch(doc: DmsDocument): void {
        const search = this.searches.get(doc.id);
        const error = search && 'error' in search ? search.error : null;
        const found = search && 'found' in search ? search.found : null;
        this._searching.set_visible(!search);
        this._search_failed.set_visible(error !== null);
        this._search_failed.set_subtitle(error ?? '');
        this._no_match.set_visible(found?.length === 0);
        this._matches.set_description(found ? _('The receipt is linked to the chosen transaction.') : '');
        this._form.set_visible(found !== null);
        this.matchRows.clear();
        let sibling: BhBuchungTrefferRow | null = null;
        for (const candidate of found ?? []) {
            const txId = candidate.transactionId;
            if (!txId) continue;
            sibling = this.matchRows.add(
                new BhBuchungTrefferRow(candidate, this.chosenTx.get(doc.id) === txId, sibling, () => {
                    this.chosenTx.set(doc.id, txId);
                    this.updateConfirm();
                }),
            );
        }
    }

    // ---------- category and reason ----------

    private fillCategories(categories: string[]): void {
        this.categories = categories;
        this.fillWith(() =>
            this._category.set_model(Gtk.StringList.new([_('— unchanged (accept AI suggestion) —'), ...categories])),
        );
    }

    private fillForm(doc: DmsDocument): void {
        const { category, reason } = this.edits.get(doc.id) ?? { category: 0, reason: '' };
        this.fillWith(() => {
            this._category.set_selected(Math.min(category, this.categories.length));
            this._reason.set_text(reason);
        });
        this.showRate(doc);
    }

    /** The category decides the VAT rate. */
    private showRate(doc: DmsDocument): void {
        const category = this.categories[this._category.get_selected() - 1];
        if (category === undefined) {
            this._category.set_subtitle(_('The VAT rate is derived from the category'));
            return;
        }
        const rate = impliedRate(category, doc.direction === 'outgoing' ? 'income' : 'expense');
        this._category.set_subtitle(fmt(_('derived VAT rate: {rate} %'), { rate: Math.round(rate * 100) }));
    }

    private keepEdit(): DmsDocument | null {
        const doc = this.filling ? null : this.currentDoc();
        if (doc) this.edits.set(doc.id, { category: this._category.get_selected(), reason: this._reason.get_text() });
        return doc;
    }

    private _onCategory(): void {
        const doc = this.keepEdit();
        if (doc) this.showRate(doc);
    }

    private _onReason(): void {
        this.keepEdit();
    }

    // ---------- confirm and undo ----------

    /** The two buttons stand below the form, on a phone at the bottom of the screen. */
    private showActions(): void {
        const doc = this.currentDoc();
        const search = doc && !this.done.has(doc.id) ? this.searches.get(doc.id) : undefined;
        const possible = search !== undefined && 'found' in search;
        const pinned = this.phoneLayout().pinActionBar;
        this._inline_actions.set_visible(possible && !pinned);
        this._action_bar.set_visible(possible && pinned);
        this.updateConfirm();
    }

    private updateConfirm(): void {
        this._confirm_button.set_sensitive(
            !this.busy && this.currentId != null && this.chosenTx.has(this.currentId) && !this.done.has(this.currentId),
        );
    }

    private async _onConfirm(): Promise<void> {
        const { entity } = this;
        const doc = this.currentDoc();
        const txId = doc ? this.chosenTx.get(doc.id) : undefined;
        if (!entity || !doc || !txId || this.busy || this.done.has(doc.id)) return;
        const edit = this.edits.get(doc.id);
        this.busy = true;
        this.updateConfirm();
        try {
            const { undo, documentWrite } = await confirmBeleg(entity, {
                documentId: doc.id,
                txId,
                category: this.categories[(edit?.category ?? 0) - 1],
                note: edit?.reason.trim() || undefined,
                aiNote: doc.aiNote,
            });
            this.done.set(doc.id, undo);
            this.markRow(doc.id);
            this.toastConfirmed(doc, documentWrite === 'failed', () => void this.undo(doc.id, entity, undo));
            // Who went on to another receipt meanwhile stays there.
            if (this.currentId === doc.id) this.open(nextOpenId(this.docs, new Set(this.done.keys()), doc.id));
            // On a phone the queue lies over the receipt: open it, so that the next one is a tap away.
            if (this.phoneLayout().reopenQueueAfterConfirm) this._split_view.set_show_sidebar(true);
        } catch (err) {
            await errorDialog(this, _('Confirming failed'), errorText(err));
        } finally {
            this.busy = false;
            this.updateConfirm();
        }
    }

    private toastConfirmed(doc: DmsDocument, markFailed: boolean, undo: () => void): void {
        const vendor = markup(doc.correspondent?.trim() || doc.title?.trim() || _('Receipt'));
        // Booked it is in both cases; only the mark in Paperless may be missing.
        if (markFailed) showToast(fmt(_('Receipt “{vendor}” booked — marking it in Paperless failed'), { vendor }));
        else showUndoToast(fmt(_('Receipt “{vendor}” booked'), { vendor }), undo);
    }

    private markRow(id: string): void {
        const row = this.listRows.get(id);
        if (row) row.confirmed = this.done.has(id);
        this.updateProgress();
    }

    private _onUndo(): void {
        const id = this.currentId;
        const snapshot = id != null ? this.done.get(id) : undefined;
        if (id != null && snapshot && this.entity) void this.undo(id, this.entity, snapshot);
        else showToast(_('Undo is no longer possible'));
    }

    /** Undoing works from what was kept when confirming, so also after the view shows something else. */
    private async undo(id: string, entity: AppEntity, snapshot: BelegConfirmUndo): Promise<void> {
        try {
            await undoConfirmBeleg(entity, snapshot);
            showToast(_('Undone'));
            if (!this.done.delete(id)) return;
            this.markRow(id);
            this.open(id);
        } catch (err) {
            await errorDialog(this, _('Undo failed'), errorText(err));
        }
    }
}
