/**
 * <BhVertraegeView> — the Verträge view (ADR 0004).
 *
 * What a running contract costs per month, and — the reason this view exists — when notice must be
 * given at the latest, as a badge that turns red while there is still time to act. Each row carries
 * the one finding that matters most (a missing debit, a returned one, a raised price), so the list
 * alone says which contract needs looking at; the detail dialog has the rest.
 *
 * Suggesting contracts from recurring debits is step 5 of the ADR and
 * deliberately absent — it belongs to a background job, not to a view.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { eur } from '../../../core/lib/format.ts';
import {
    type ContractFilter,
    type ContractOverview,
    type ContractSummary,
    deadlineUrgency,
    filterContracts,
    latestFinding,
    monthlyTotal,
} from '../../../core/contracts/contract-list.ts';
import type { AppEntity } from '../entities.ts';
import { _, _n, _p, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import { reads } from '../read/index.ts';
import { showToast } from '../toast.ts';
import '../widgets/filter-chips.ts';
import type { BhFilterChips } from '../widgets/filter-chips.ts';
import { hideOnPhone } from '../widgets/responsive.ts';
import type { ViewAction } from '../view.ts';
import Template from './vertraege-view.blp?template';
import { errorDialog } from './dialogs.ts';
import { saveFileViaDialog } from './datei-oeffnen.ts';
import { applyScrollHook, GroupRows, loadIntoStack, LoadToken } from './util.ts';
import './kpi-reihe.ts';
import type { BhKpiReihe } from './kpi-reihe.ts';
import './leer-hinweis.ts';
import type { BhLeerHinweis } from './leer-hinweis.ts';
import { BhVertragDetailDialog } from './vertrag-detail-dialog.ts';
import { BhVertragFormDialog } from './vertrag-form-dialog.ts';
import { BhVertragRow } from './vertrag-row.ts';

/** The filter chips over the list. */
const FILTERS: { key: ContractFilter; label: string }[] = [
    { key: 'all', label: _('All') },
    { key: 'active', label: _p('contract filter', 'Active') },
    { key: 'deadline', label: _p('contract filter', 'Deadline near') },
    { key: 'archived', label: _p('contract filter', 'Archived') },
];

export class BhVertraegeView extends Adw.Bin {
    declare private _breakpoint_bin: Adw.BreakpointBin;
    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _scroller: Gtk.ScrolledWindow;
    declare private _kpis: BhKpiReihe;
    declare private _filters: BhFilterChips;
    declare private _actions: Gtk.Box;
    declare private _list_group: Adw.PreferencesGroup;
    declare private _nothing_yet: BhLeerHinweis;
    declare private _nothing_here: BhLeerHinweis;

    static {
        GObject.registerClass(
            {
                GTypeName: 'BhVertraegeView',
                Template,
                InternalChildren: [
                    'breakpoint_bin',
                    'stack',
                    'error_page',
                    'scroller',
                    'kpis',
                    'filters',
                    'actions',
                    'list_group',
                    'nothing_yet',
                    'nothing_here',
                ],
            },
            this,
        );
    }

    private readonly token = new LoadToken();
    private readonly listRows: GroupRows;
    private entity: AppEntity | null = null;
    private year = new Date().getFullYear();
    private overview: ContractOverview | null = null;
    private filter: ContractFilter = 'all';
    private shown: BhVertragRow[] = [];

    constructor() {
        super();
        this.listRows = new GroupRows(this._list_group);
        this._filters.fill(FILTERS, this.filter, (key) => {
            this.filter = key;
            this.render();
        });
        // Both buttons are in the header bar on a phone, see headerActions().
        hideOnPhone(this._actions);
        // Every render makes new rows, and `current-breakpoint` fires only when the width crosses
        // 450 px, so the view tells its rows instead of each of them listening.
        this._breakpoint_bin.connect('notify::current-breakpoint', () => {
            for (const row of this.shown) row.setNarrow(this.narrow);
        });
    }

    private get narrow(): boolean {
        return this._breakpoint_bin.get_current_breakpoint() !== null;
    }

    reload(entity: AppEntity, year: number): void {
        this.entity = entity;
        if (year > 0) this.year = year;
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('Contracts could not be loaded'),
            load: () => reads.contracts(entity.id),
            fill: (overview) => {
                this.overview = overview;
                this.fillKpis(overview);
                this.render();
                applyScrollHook(this._scroller);
            },
        });
    }

    /** Lead with what the contracts cost and how many deadlines are close enough to act on. */
    private fillKpis(overview: ContractOverview): void {
        const live = filterContracts(overview.contracts, 'all');
        const active = live.filter((c) => c.status === 'active');
        const urgent = live.filter((c) => deadlineUrgency(c.deadline) === 'urgent');
        const soon = live.filter((c) => deadlineUrgency(c.deadline) === 'soon');
        const withFinding = live.filter((c) => (overview.findings[c.id]?.length ?? 0) > 0);
        this._kpis.fill([
            {
                label: _('Per month'),
                value: eur(monthlyTotal(live)),
                sub: fmt(_n('{n} active contract', '{n} active contracts', active.length), { n: active.length }),
            },
            {
                label: _('Per year'),
                value: eur(Math.round(monthlyTotal(live) * 1200) / 100),
                sub: _('derived from the intervals'),
            },
            {
                label: _('Deadline near'),
                value: String(urgent.length + soon.length),
                accent: urgent.length > 0 ? 'error' : undefined,
                sub: fmt(_n('{n} of them urgent', '{n} of them urgent', urgent.length), { n: urgent.length }),
            },
            {
                label: _('Needs a look'),
                value: String(withFinding.length),
                accent: withFinding.length > 0 ? 'error' : undefined,
                sub: _('missing, returned or changed debits'),
            },
        ]);
    }

    /**
     * What the content header offers on a phone: create a contract, export the deadlines.
     *
     * The same as the buttons above the list, which is why those are simply hidden at this width.
     */
    headerActions(): ViewAction[] {
        return [
            { label: _('New contract'), primary: true, run: () => void this.edit(null) },
            {
                label: _('Export deadlines'),
                iconName: 'x-office-calendar-symbolic',
                run: () => void this.exportDeadlines(),
            },
        ];
    }

    private render(): void {
        const { overview } = this;
        if (!overview) return;
        const live = filterContracts(overview.contracts, 'all').length;
        this._list_group.set_description(fmt(_n('{n} contract', '{n} contracts', live), { n: live }));
        this.shown = filterContracts(overview.contracts, this.filter)
            .sort(byDeadlineThenName)
            .map((c) => new BhVertragRow(c, latestFinding(overview.findings[c.id]), () => this.openDetail(c)));
        for (const row of this.shown) row.setNarrow(this.narrow);
        this.listRows.fill(this.shown);

        const nothing = this.shown.length === 0;
        this._nothing_yet.set_visible(nothing && overview.contracts.length === 0);
        this._nothing_here.set_visible(nothing && overview.contracts.length > 0);
        this._nothing_here.description =
            this.filter === 'archived'
                ? _('No contract has been archived yet.')
                : _('No contract is in this state — another filter shows more.');
    }

    private _onShowAll(): void {
        this._filters.select('all');
    }

    private _onExport(): void {
        void this.exportDeadlines();
    }

    private _onNew(): void {
        void this.edit(null);
    }

    private openDetail(c: ContractSummary): void {
        const entity = this.entity;
        if (!entity) return;
        const dialog = new BhVertragDetailDialog();
        dialog.openOver(this, entity, c.id, {
            onEdit: () => void this.edit(c),
            onChanged: () => this.reload(entity, this.year),
        });
    }

    /** Open the form; `null` creates a contract. Re-reads the list on save. */
    private async edit(c: ContractSummary | null): Promise<void> {
        const entity = this.entity;
        if (!entity) return;
        try {
            const accounts = await reads.contractAccounts(entity.id);
            new BhVertragFormDialog().openOver(this, entity, c, accounts, () => this.reload(entity, this.year));
        } catch (err) {
            await errorDialog(this, _('Accounts could not be loaded'), errorText(err));
        }
    }

    /**
     * The upcoming notice deadlines as an .ics file — the point being that the deadline then also
     * exists where someone actually looks, which is their calendar, not this app.
     */
    private async exportDeadlines(): Promise<void> {
        const entity = this.entity;
        if (!entity) return;
        try {
            const ics = await reads.contractDeadlinesIcs(entity.id);
            saveFileViaDialog(
                this,
                `kuendigungsfristen-${entity.id}.ics`,
                new TextEncoder().encode(ics),
                _('Deadlines'),
            );
        } catch (err) {
            void errorDialog(this, _('Export failed'), errorText(err));
            return;
        }
        showToast(_('Deadlines exported'));
    }
}

/** The urgent deadlines first — what the view is for — then alphabetically. */
function byDeadlineThenName(a: ContractSummary, b: ContractSummary): number {
    const left = a.deadline.kind === 'fixed' ? a.deadline.daysLeft : Number.MAX_SAFE_INTEGER;
    const right = b.deadline.kind === 'fixed' ? b.deadline.daysLeft : Number.MAX_SAFE_INTEGER;
    return left === right ? a.name.localeCompare(b.name) : left - right;
}
