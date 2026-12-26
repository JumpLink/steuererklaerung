/**
 * <BhZuPruefenView> — the "To review" tab of the transactions.
 *
 * The queue holds what nothing classified and what only a catch-all rule caught. Each is confirmed (the
 * category counts as checked, the EÜR does not change, see `confirmClassification`) or reclassified.
 * ←/→ step through the open ones, Enter confirms, and the bar counts what was handled since the view was
 * opened. The same layout and keys as the receipt inbox, so that both feel like one.
 */

import Adw from '@girs/adw-1';
import Gtk from '@girs/gtk-4.0';
import Gdk from '@girs/gdk-4.0';
import GObject from '@girs/gobject-2.0';

import Template from './zu-pruefen-view.blp?template';
import { nextOpenId, reviewProgressLabel, stepOpenId } from '../../../core/presenters/belege.ts';
import { loadZuPruefen, type ZuPruefenRow } from '../../../core/presenters/zu-pruefen.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { appSession } from '../data/session.ts';
import { loadDms } from '../data/settings.ts';
import type { AppEntity } from '../entities.ts';
import { LoadToken, loadIntoStack, markup } from './util.ts';
import { showToast } from '../toast.ts';
import { errorDialog } from './dialogs.ts';
import { BhUmbuchenDialog } from './umbuchen-dialog.ts';
import { BhTxDetailDialog } from './tx-detail-dialog.ts';
import { BhRegelAusAuswahlDialog } from './regel-aus-auswahl-dialog.ts';
import { BhErstattungGroup } from './erstattung-group.ts';
import { navigateTo } from '../nav.ts';
import { _, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import './pruefen-detail.ts';
import type { BhPruefenDetail } from './pruefen-detail.ts';
import { BhPruefenRow } from './pruefen-row.ts';

export class BhZuPruefenView extends Adw.Bin {
    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _progress_label: Gtk.Label;
    declare private _progress_bar: Gtk.ProgressBar;
    declare private _list_box: Gtk.ListBox;
    declare private _regel_button: Gtk.Button;
    declare private _detail: BhPruefenDetail;

    static {
        GObject.registerClass(
            {
                GTypeName: 'BhZuPruefenView',
                Template,
                InternalChildren: [
                    'stack',
                    'error_page',
                    'progress_label',
                    'progress_bar',
                    'list_box',
                    'regel_button',
                    'detail',
                ],
            },
            this,
        );
    }

    private readonly token = new LoadToken();
    private entity?: AppEntity;
    private year = 0;
    /** Every transaction that was in the queue since the view was opened; handled ones stay listed. */
    private items: ZuPruefenRow[] = [];
    /** The handled ones, and what was done with them. */
    private readonly done = new Map<string, string>();
    private readonly listRows = new Map<string, BhPruefenRow>();
    /** Marked for "Rule from selection". */
    private readonly marked = new Set<string>();
    private currentId: string | null = null;
    private selecting = false;
    private busy = false;

    constructor() {
        super();
        this._detail.listen({
            step: (dir) => this.step(dir),
            reclassify: () => this.openUmbuchen(),
            confirm: () => void this.confirm(),
            details: () => this.openDetail(),
            allTransactions: () => navigateTo(this, 'transactions', 'buchungen'),
        });
        const key = new Gtk.EventControllerKey();
        key.connect('key-pressed', (_c, keyval) => this.onKeyPressed(keyval));
        this.add_controller(key);
    }

    private _onSelected(_list: Gtk.ListBox, row: Gtk.ListBoxRow | null): void {
        if (this.selecting || !(row instanceof BhPruefenRow) || row.item.id === this.currentId) return;
        this.currentId = row.item.id;
        this.renderDetail();
    }

    private _onRule(): void {
        this.openRegelAusAuswahl();
    }

    reload(entity: AppEntity, year: number): void {
        this.entity = entity;
        this.year = year;
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('Transactions to review could not be loaded'),
            load: () => loadZuPruefen(appSession(), entity, year),
            fill: (data) => {
                this.items = data.rows;
                this.done.clear();
                this.marked.clear();
                this.currentId = this.items[0]?.id ?? null;
                this.renderList();
                this.updateProgress();
                this.renderDetail();
                this.focusCurrentRow();
                if (process.env.STEUER_APP_DEBUG) console.error(`[app] Zu prüfen ${year} ok: ${this.items.length}`);
            },
        });
    }

    /**
     * Re-read the queue after a write that may move several bookings at once (Umbuchen, a new rule):
     * what left it counts as handled, what is new is appended — the progress of this session stays.
     */
    private async refresh(why: string): Promise<void> {
        const entity = this.entity;
        if (!entity) return;
        appSession().invalidate(entity.id, this.year);
        try {
            const { rows } = await loadZuPruefen(appSession(), entity, this.year);
            const now = new Map(rows.map((r) => [r.id, r]));
            for (const item of this.items) {
                if (!now.has(item.id) && !this.done.has(item.id)) this.done.set(item.id, why);
            }
            this.items = this.items.map((i) => now.get(i.id) ?? i);
            for (const r of rows) if (!this.items.some((i) => i.id === r.id)) this.items.push(r);
            for (const id of this.marked) if (this.done.has(id)) this.marked.delete(id);
            if (this.currentId == null || this.done.has(this.currentId)) {
                this.currentId = nextOpenId(this.items, this.doneIds(), this.currentId ?? undefined);
            }
            this.renderList();
            this.updateProgress();
            this.renderDetail();
            this.focusCurrentRow();
        } catch (err) {
            await errorDialog(this, _('Reload failed'), errorText(err));
        }
    }

    // ---------- queue ----------

    private renderList(): void {
        this.selecting = true;
        this._list_box.remove_all();
        this.listRows.clear();
        for (const item of this.items) {
            const row = new BhPruefenRow(item, this.marked.has(item.id), (on) => {
                if (on) this.marked.add(item.id);
                else this.marked.delete(item.id);
                this.updateRegelButton();
            });
            row.handled = this.done.get(item.id);
            this.listRows.set(item.id, row);
            this._list_box.append(row);
        }
        this.selecting = false;
        this.selectRow(this.currentId);
        this.updateRegelButton();
    }

    private selectRow(id: string | null): void {
        this.selecting = true;
        const row = id != null ? this.listRows.get(id) : undefined;
        if (row) this._list_box.select_row(row);
        else this._list_box.unselect_all();
        this.selecting = false;
    }

    private updateProgress(): void {
        const total = this.items.length;
        const done = this.done.size;
        this._progress_label.set_label(reviewProgressLabel(total, done));
        this._progress_bar.set_fraction(total > 0 ? done / total : 0);
    }

    private updateRegelButton(): void {
        const n = this.marked.size;
        this._regel_button.set_sensitive(n > 0);
        this._regel_button.set_label(n > 0 ? fmt(_('Rule from selection ({n})'), { n }) : _('Rule from selection'));
    }

    private doneIds(): Set<string> {
        return new Set(this.done.keys());
    }

    private current(): ZuPruefenRow | null {
        return this.items.find((i) => i.id === this.currentId) ?? null;
    }

    // ---------- keyboard ----------

    /** ←/→ step through the OPEN bookings, Enter confirms — unless a text field owns the keys. */
    private onKeyPressed(keyval: number): boolean {
        if (this.items.length === 0) return false;
        const focus = (this.get_root() as Gtk.Window | null)?.get_focus();
        if (focus instanceof Gtk.Text || focus instanceof Gtk.TextView) return false;
        if (keyval === Gdk.KEY_Return || keyval === Gdk.KEY_KP_Enter) {
            void this.confirm();
            return true;
        }
        if (keyval !== Gdk.KEY_Left && keyval !== Gdk.KEY_Right) return false;
        this.step(keyval === Gdk.KEY_Right ? 1 : -1);
        return true;
    }

    private step(dir: 1 | -1): void {
        const next = stepOpenId(this.items, this.doneIds(), this.currentId, dir);
        if (next == null || next === this.currentId) return;
        this.currentId = next;
        this.selectRow(next);
        this.renderDetail();
        this.focusCurrentRow();
    }

    // ---------- detail ----------

    private renderDetail(): void {
        const item = this.current();
        if (!item) {
            this._detail.showAllDone(
                this.done.size === 0
                    ? fmt(_('Every transaction in {year} is classified by a receipt, an own rule or by hand.'), {
                          year: this.year,
                      })
                    : _(
                          'All transactions in this list are confirmed or reclassified. New transactions that are only classified by a guess show up here.',
                      ),
            );
            return;
        }
        const handled = this.done.get(item.id);
        if (handled != null) {
            this._detail.showHandled(item, handled);
            return;
        }
        const refund =
            item.grund === 'erstattung' && this.entity
                ? new BhErstattungGroup().ask(this, this.entity, this.year, item.id, (what) => void this.refresh(what))
                : null;
        this._detail.showOpen(item, refund);
    }

    // ---------- actions ----------

    private async confirm(): Promise<void> {
        const item = this.current();
        const entity = this.entity;
        if (!item || !entity || this.busy || this.done.has(item.id) || item.grund !== 'auffangregel') return;
        this.busy = true;
        this._detail.setBusy(true);
        try {
            await runAction(
                'confirm_classification',
                { entityId: entity.id, year: this.year, transactionId: item.id },
                { origin: 'desktop', context: { extra: { session: appSession() } } },
            );
            const what = fmt(_('confirmed: {category}'), { category: item.category });
            this.done.set(item.id, what);
            const row = this.listRows.get(item.id);
            if (row) row.handled = what;
            this.updateProgress();
            showToast(fmt(_('Confirmed: {category}'), { category: markup(item.category) }));
            if (this.currentId === item.id) {
                this.currentId = nextOpenId(this.items, this.doneIds(), item.id);
                this.selectRow(this.currentId);
                this.renderDetail();
                this.focusCurrentRow();
            }
        } catch (err) {
            await errorDialog(this, _('Confirming failed'), errorText(err));
        } finally {
            this.busy = false;
            this._detail.setBusy(false);
        }
    }

    private openUmbuchen(): void {
        const item = this.current();
        const entity = this.entity;
        if (!item || !entity) return;
        new BhUmbuchenDialog(
            entity,
            this.year,
            {
                transactionId: item.id,
                category: item.category,
                source: item.source,
                counterparty: item.counterparty,
                purpose: item.purpose,
                note: item.note,
            },
            (message, changed) => {
                showToast(message);
                if (changed) void this.refresh(_('reclassified'));
            },
        ).present(this);
    }

    private openDetail(): void {
        const item = this.current();
        const entity = this.entity;
        if (!item || !entity) return;
        let paperlessBase: string | null = null;
        try {
            paperlessBase = loadDms(entity).paperlessUrl ?? null;
        } catch {
            paperlessBase = null;
        }
        new BhTxDetailDialog().openOver(this, item, paperlessBase, {
            entity,
            year: this.year,
            onChanged: () => void this.refresh(_('changed')),
        });
    }

    private openRegelAusAuswahl(): void {
        const entity = this.entity;
        if (!entity || this.marked.size === 0) return;
        new BhRegelAusAuswahlDialog(entity, this.year, [...this.marked], (message) => {
            showToast(message);
            void this.refresh(_('by rule'));
        }).present(this);
    }

    private focusCurrentRow(): void {
        const row = this.currentId != null ? this.listRows.get(this.currentId) : undefined;
        row?.grab_focus();
    }
}
