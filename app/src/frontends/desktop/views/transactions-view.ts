/**
 * <BhTransactionsView> — the Buchungen view.
 *
 * The v2 design (01-buchungen.png): a KPI-card row, a search box, filter chips
 * (Alle · Einnahmen · Ausgaben · Ohne Beleg), then one row per booking with an "ohne Beleg" badge
 * where a Vorsteuer expense lacks its receipt, and a click → the full transaction detail.
 *
 * Unlike the first port (a raw store read), the list is the ENRICHED aggregate the web Transaktionen
 * uses (classification + linked receipt + raw bank fields), so it can show the receipt state and the
 * per-row detail. Data + join live in the shared core presenter (presenters/buchungen.ts) — the SAME
 * receipt-join the web year-cache uses (async; shares the session's warm aggregate + document caches).
 *
 * „Auswählen“ (Idee 14) turns the expense rows into check rows; „Projekt zuordnen“ then assigns all marked
 * expenses to one project (optionally remembering the shared text as a project rule). A row shows its
 * project, and the booking detail sets and takes it back.
 */

import Adw from '@girs/adw-1';
import type Gtk from '@girs/gtk-4.0';
import GObject from '@girs/gobject-2.0';
import GLib from '@girs/glib-2.0';

import Template from './transactions-view.blp';
import type { EnrichedTxData, EnrichedTxRow } from '../../../core/presenters/buchungen.ts';
import type { ProjektAnsicht } from '../../../core/presenters/projekt.ts';
import { appSession } from '../data/session.ts';
import { reads } from '../read/index.ts';
import { loadDms } from '../data/settings.ts';
import { takeProjectBack } from '../data/projects.ts';
import { errorText } from '../error-text.ts';
import { errorDialog } from './dialogs.ts';
import type { AppEntity } from '../entities.ts';
import { eur } from '../../../core/lib/format.ts';
import { showToast, showUndoToast } from '../toast.ts';
import { BhProjektZuordnenDialog } from './projekt-zuordnen-dialog.ts';
import { BhTxDetailDialog } from './tx-detail-dialog.ts';
import { GroupRows, LoadToken, loadIntoStack, markup } from './util.ts';
import { BhBuchungRow, isOhneBeleg } from './buchung-row.ts';
import type { Kpi } from './kpi-inhalt.ts';
import './kpi-reihe.ts';
import type { BhKpiReihe } from './kpi-reihe.ts';
import './leer-hinweis.ts';
import type { BhLeerHinweis } from './leer-hinweis.ts';
import '../widgets/filter-chips.ts';
import type { BhFilterChips } from '../widgets/filter-chips.ts';
import { onNarrow } from '../widgets/narrow.ts';
import { kpiBlockMode, phoneSubtitleLines, searchVisible } from '../widgets/phone-rules.ts';
import type { ViewAction } from '../view.ts';
import { navigateTo } from '../nav.ts';
import { _, fmt } from '../i18n.ts';

/** Cap the rendered rows — a non-virtualised boxed list stays snappy up to a few hundred. */
const MAX_ROWS = 400;

/**
 * Rows built per main-loop turn. Building and laying out 400 ActionRows in one go held the loop for
 * ~450 ms after the page reported ready; in batches each turn is a frame or two and the window keeps
 * painting (and the first screenful is there at once).
 */
const ROW_BATCH = 40;

type TxFilter = 'all' | 'income' | 'expense' | 'ohneBeleg';
const FILTERS: { key: TxFilter; label: string }[] = [
    { key: 'all', label: _('All') },
    { key: 'income', label: _('Income') },
    { key: 'expense', label: _('Expenses') },
    { key: 'ohneBeleg', label: _('Without receipt') },
];

export class BhTransactionsView extends Adw.Bin {
    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _kpis: BhKpiReihe;
    declare private _figures: Adw.PreferencesGroup;
    declare private _figures_row: Adw.ExpanderRow;
    declare private _figures_kpis: BhKpiReihe;
    declare private _search_revealer: Gtk.Revealer;
    declare private _search_entry: Gtk.SearchEntry;
    declare private _filters: BhFilterChips;
    declare private _list_group: Adw.PreferencesGroup;
    declare private _select_bar: Gtk.Box;
    declare private _assign: Gtk.Button;
    declare private _select: Gtk.Button;
    declare private _nothing_found: BhLeerHinweis;
    declare private _nothing_yet: BhLeerHinweis;

    static {
        GObject.registerClass(
            {
                GTypeName: 'BhTransactionsView',
                Template,
                InternalChildren: [
                    'stack',
                    'error_page',
                    'kpis',
                    'figures',
                    'figures_row',
                    'figures_kpis',
                    'search_revealer',
                    'search_entry',
                    'filters',
                    'list_group',
                    'select_bar',
                    'assign',
                    'select',
                    'nothing_found',
                    'nothing_yet',
                ],
            },
            this,
        );
    }

    private readonly token = new LoadToken();
    private readonly list: GroupRows;
    private rows: EnrichedTxRow[] = [];
    private filter: TxFilter = 'all';
    private search = '';
    private paperlessBase: string | null = null;
    /** Held so a row action (Umbuchen) can reload the same entity-year it was opened for. */
    private entity: AppEntity | null = null;
    private year = 0;
    /** Whether the current entity's rows carry the EÜR classification (business) vs a raw list (privat). */
    private classified = true;
    /** The projects of the year (Idee 14); null for a privat entity or when they could not be read. */
    private projekte: ProjektAnsicht | null = null;
    /** The projects a booking may be assigned to. */
    private projektAuswahl: { id: string; name: string }[] = [];
    /** „Auswählen“: the expense rows carry a check box, a click toggles instead of opening the detail. */
    private selecting = false;
    private readonly marked = new Set<string>();
    /** The idle source that builds the remaining rows; replaced or removed by the next render. */
    private rowSource = 0;
    /** Mirrors the window's `narrow`; the KPI block, the search entry and the subtitles follow it. */
    private phone = false;
    /** The header menu's Search was pressed — the entry stays revealed until the width widens. */
    private searchRequested = false;
    private kpis: Kpi[] = [];

    /** On a phone the search entry hides behind the header menu, which is where GNOME puts it. */
    headerActions(): ViewAction[] {
        return [
            {
                label: _('Search'),
                iconName: 'edit-find-symbolic',
                run: () => {
                    this.searchRequested = true;
                    this.applySearchVisibility();
                    this._search_entry.grab_focus();
                },
            },
        ];
    }

    private applySearchVisibility(): void {
        this._search_revealer.set_reveal_child(searchVisible(this.phone, this.searchRequested, this.search));
    }

    constructor() {
        super();
        this.list = new GroupRows(this._list_group);
        onNarrow(this, (narrow) => {
            if (narrow === this.phone) return;
            this.phone = narrow;
            if (!narrow) this.searchRequested = false;
            this.applySearchVisibility();
            this.showFigures();
            if (this.rows.length) this.renderList();
        });
    }

    private _onSearchChanged(): void {
        this.search = (this._search_entry.get_text() ?? '').trim().toLowerCase();
        this.applySearchVisibility();
        this.renderList();
    }

    reload(entity: AppEntity, year: number): void {
        this.entity = entity;
        this.year = year;
        // A business entity (ELSTER config) gets the classified aggregate (categories + receipts →
        // "ohne Beleg"); a `privat` entity gets the raw cash list (no Vorsteuer/Beleg concept).
        const business = !!entity.elster;
        this.filter = 'all';
        // A raw `privat` list knows neither input tax nor receipts.
        this._filters.fill(business ? FILTERS : FILTERS.filter((f) => f.key !== 'ohneBeleg'), 'all', (key) => {
            this.filter = key;
            this.renderList();
        });
        // STEUER_APP_SEARCH=<text> (dev/testing hook): prefill the search box, so the rig can reach
        // the filtered-to-nothing empty state — the one a screenshot otherwise cannot produce,
        // because there is no way to type into an entry over D-Bus.
        const preset = process.env.STEUER_APP_SEARCH;
        if (preset) {
            this.search = preset.trim().toLowerCase();
            this._search_entry.set_text(preset);
        }
        try {
            this.paperlessBase = business ? (loadDms(entity).paperlessUrl ?? null) : null;
        } catch {
            this.paperlessBase = null;
        }
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('Could not load the transactions'),
            load: () => reads.transaktionen(entity, year),
            fill: ({ data, projekte, projektAuswahl, projekteFehler }) => {
                if (projekteFehler) console.error(`[app] Projekte: ${projekteFehler}`);
                this.projekte = projekte;
                this.projektAuswahl = projektAuswahl;
                this.fill(data, year);
            },
        });
    }

    private fill(data: EnrichedTxData, year: number): void {
        this.rows = data.rows;
        this.classified = data.classified;
        // A reload (after an assignment) ends the selection; ids of rows that are gone stay out of it.
        this.selecting = false;
        this.marked.clear();
        this.fillKpi(data, year);
        this.renderList();
        if (process.env.STEUER_APP_DEBUG) console.error(`[app] Buchungen ${year} ok: ${data.rows.length} Zeilen`);
    }

    private fillKpi(data: EnrichedTxData, year: number): void {
        const t = data.totals;
        // The net figures come from the EÜR aggregate (same numbers the Steuer view shows); the count
        // is the classified rows. Ausgaben is a positive magnitude in the aggregate — show it signed.
        this.kpis = [
            { label: fmt(_('Transactions {year}'), { year }), value: String(data.rows.length) },
            { label: _('Income'), value: eur(t.incomeNet), accent: 'success', sub: fmt(_('net {year}'), { year }) },
            { label: _('Expenses'), value: eur(-t.expenseNet), accent: 'error', sub: fmt(_('net {year}'), { year }) },
            { label: _('Balance'), value: eur(t.profit), accent: t.profit >= 0 ? 'success' : 'error' },
        ];
        this._kpis.fill(this.kpis);
        this._figures_kpis.fill(this.kpis);
        const balance = this.kpis[this.kpis.length - 1];
        this._figures_row.set_subtitle(markup(`${balance.label}: ${balance.value}`));
        this.showFigures();
    }

    /**
     * A list view's numbers are context, not content: on a phone they are one closed row that says the
     * balance, so the first booking does not start below the fold.
     */
    private showFigures(): void {
        const cards = kpiBlockMode(this.phone, this.kpis.length) === 'cards';
        this._kpis.set_visible(cards);
        this._figures.set_visible(!cards);
    }

    /** Apply the active chip + the search text, then render the visible rows. */
    private renderList(): void {
        const q = this.search;
        const shown = this.rows.filter((r) => {
            if (this.filter === 'income' && r.kind !== 'income') return false;
            if (this.filter === 'expense' && r.kind !== 'expense') return false;
            if (this.filter === 'ohneBeleg' && !isOhneBeleg(r)) return false;
            if (q) {
                const hay = `${r.counterparty ?? ''} ${r.purpose ?? ''} ${r.category ?? ''}`.toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
        this.fillList(shown);
    }

    /** Ctrl+F lands here — the {@link Searchable} seam the window asks the visible view for. */
    focusSearch(): void {
        this._search_entry.grab_focus();
    }

    /** The way out of a filter that matched nothing. */
    private _onResetFilters(): void {
        this.search = '';
        this._search_entry.set_text('');
        this._filters.select('all');
    }

    private _onConnectAccount(): void {
        navigateTo(this, 'konten');
    }

    private fillList(rows: EnrichedTxRow[]): void {
        this.cancelRowBuild();
        this.list.clear();
        const shown = rows.slice(0, MAX_ROWS);
        this._list_group.set_description(
            rows.length > shown.length
                ? fmt(_('{shown} of {total} shown'), { shown: shown.length, total: rows.length })
                : fmt(_('{total} total'), { total: rows.length }),
        );
        this.showSelectBar();
        // Two kinds of empty, two answers: a filter that matched nothing wants to be widened, and no
        // transactions at all means that no account is connected yet.
        const filtered = this.search !== '' || this.filter !== 'all';
        this._nothing_found.set_visible(shown.length === 0 && filtered);
        this._nothing_yet.set_visible(shown.length === 0 && !filtered);
        const first = shown.slice(0, ROW_BATCH);
        for (const r of first) this.list.add(this.buildRow(r));
        this.applyDetailHook(shown);
        this.buildRestInBatches(shown, first.length);
    }

    private cancelRowBuild(): void {
        if (this.rowSource) GLib.source_remove(this.rowSource);
        this.rowSource = 0;
    }

    /** Build `shown[from…]` ROW_BATCH at a time on idle; a newer render cancels what is left. */
    private buildRestInBatches(shown: EnrichedTxRow[], from: number): void {
        let next = from;
        if (next >= shown.length) return;
        this.rowSource = GLib.idle_add(GLib.PRIORITY_LOW, () => {
            const end = Math.min(next + ROW_BATCH, shown.length);
            for (; next < end; next++) this.list.add(this.buildRow(shown[next]));
            if (next < shown.length) return GLib.SOURCE_CONTINUE;
            this.rowSource = 0;
            return GLib.SOURCE_REMOVE;
        });
    }

    /** Only a business entity has projects to assign to. */
    private showSelectBar(): void {
        this._select_bar.set_visible(this.classified && this.entity != null);
        this._select.set_label(this.selecting ? _('Done') : _('Select'));
        this._select.set_tooltip_text(
            this.selecting ? _('End selection') : _('Mark expenses to assign them to a project'),
        );
        this._assign.set_visible(this.selecting);
        const n = this.marked.size;
        this._assign.set_label(n > 0 ? fmt(_('Assign to project ({n})'), { n }) : _('Assign to project'));
        this._assign.set_sensitive(n > 0);
    }

    private _onSelect(): void {
        this.selecting = !this.selecting;
        this.marked.clear();
        this.renderList();
    }

    private _onAssign(): void {
        this.openZuordnen();
    }

    private openZuordnen(): void {
        const entity = this.entity;
        if (!entity || this.marked.size === 0) return;
        const ids = [...this.marked];
        new BhProjektZuordnenDialog(
            entity,
            this.year,
            ids,
            this.projektAuswahl,
            true,
            (message, geaendert) => {
                appSession().invalidate(entity.id, this.year);
                this.reload(entity, this.year);
                if (geaendert.length === 0) return showToast(message);
                showUndoToast(message, () => {
                    takeProjectBack(entity, this.year, geaendert)
                        .then((danach) => {
                            showToast(danach);
                            this.reload(entity, this.year);
                        })
                        .catch((err: unknown) => errorDialog(this, _('Could not take back'), errorText(err)));
                });
            },
            this,
        ).present(this);
    }

    private buildRow(r: EnrichedTxRow): BhBuchungRow {
        const projekte = this.projekte?.buchungen[r.id]?.projekte.map((p) => p.projektName) ?? [];
        const row = new BhBuchungRow(r, projekte, {
            // Only expenses are assigned to a project.
            mark:
                this.selecting && r.amount < 0
                    ? {
                          marked: this.marked.has(r.id),
                          toggle: (on) => {
                              if (on) this.marked.add(r.id);
                              else this.marked.delete(r.id);
                              this.showSelectBar();
                          },
                      }
                    : undefined,
            open: () => this.openDetail(r),
        });
        // A three-line subtitle makes a 40-row list unscannable at phone width.
        if (this.phone) row.set_subtitle_lines(phoneSubtitleLines(true));
        return row;
    }

    /**
     * `STEUER_APP_TX_DETAIL=1` (dev/testing hook): open the detail sheet on the first row, so the
     * Umbuchen affordance can be captured. An Adw.Dialog renders inside the window.
     */
    private applyDetailHook(rows: EnrichedTxRow[]): void {
        if (process.env.STEUER_APP_TX_DETAIL !== '1') return;
        const first = rows.find((r) => r.category);
        if (first) this.openDetail(first);
    }

    private openDetail(r: EnrichedTxRow): void {
        const entity = this.entity;
        if (!entity) return;
        new BhTxDetailDialog().open(this, r, this.paperlessBase, {
            entity,
            year: this.year,
            projekt: this.classified
                ? {
                      projekte: this.projektAuswahl,
                      ansicht: this.projekte?.buchungen[r.id] ?? null,
                  }
                : undefined,
            onChanged: () => {
                // A reclassification changes what the EÜR sums, not just this row's label.
                appSession().invalidate(entity.id, this.year);
                this.reload(entity, this.year);
            },
        });
    }
}
