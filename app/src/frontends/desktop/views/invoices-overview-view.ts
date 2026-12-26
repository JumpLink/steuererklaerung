/**
 * <BhInvoicesOverviewView> — the "Overview" tab of the invoices hub (issue #330).
 *
 * One page per entity: issued but never sent, the next recurring invoices, work on no invoice yet,
 * invoices the bank shows as paid, and what is owed. Every invoice stands in one group only, the one
 * that says what to do about it. Read-only: a row opens the invoice or the view that can act.
 */

import Adw from '@girs/adw-1';
import type Gtk from '@girs/gtk-4.0';
import GObject from '@girs/gobject-2.0';

import Template from './invoices-overview-view.blp?template';
import {
    type InvoicesOverview,
    type IssuedOverview,
    loadCapabilities,
    loadInvoicesOverview,
    loadOutgoingInvoices,
    type OutgoingInvoiceSummary,
    type OverviewDraft,
    type OverviewInvoice,
    type RecurringDueEntry,
    type UnbilledWork,
} from '../../../core/presenters/rechnungen.ts';
import { localDay } from '../../../core/lib/dates.ts';
import { deDate, eur } from '../../../core/lib/format.ts';
import { _, _n, _p, fmt } from '../i18n.ts';
import type { AppEntity } from '../entities.ts';
import { navigateTo } from '../nav.ts';
import { BhRechnungDetailDialog } from './rechnung-detail-dialog.ts';
import { GroupRows, LoadToken, applyScrollHook, loadIntoStack, markup } from './util.ts';
import { BhAmountNextRow } from './amount-next-row.ts';
import type { Kpi } from './kpi-inhalt.ts';
import './kpi-reihe.ts';
import type { BhKpiReihe } from './kpi-reihe.ts';
import './leer-hinweis.ts';
import type { BhLeerHinweis } from './leer-hinweis.ts';

interface Loaded {
    overview: InvoicesOverview;
    /** The list behind it: the detail dialog takes the back-end's own record. */
    list: OutgoingInvoiceSummary[];
}

const hours = (seconds: number): string =>
    fmt(_('{n} h'), { n: (seconds / 3600).toLocaleString('de-DE', { maximumFractionDigits: 2 }) });

const invoiceCount = (n: number): string => fmt(_n('{n} invoice', '{n} invoices', n), { n });

const daysOverdue = (n: number): string => fmt(_n('{n} day overdue', '{n} days overdue', n), { n });

function sendText(inv: OverviewInvoice): string | null {
    const { state, at, to, error } = inv.send;
    // Unpaid, it stands in the group that says so; paid, it no longer matters.
    if (state === 'none') return null;
    const date = at ? deDate(localDay(at)) : '';
    if (state === 'failed')
        return fmt(_('sending failed on {date}: {error}'), { date, error: error ?? _('unknown error') });
    return to.length
        ? fmt(_('sent on {date} to {address}'), { date, address: to.join(', ') })
        : fmt(_('sent on {date}'), { date });
}

function dateText(inv: OverviewInvoice): string | null {
    if (inv.payment === 'paid' || inv.payment === 'presumably_paid')
        return inv.issueDate ? fmt(_('issued {date}'), { date: deDate(inv.issueDate) }) : null;
    if (!inv.dueDate) return _('no due date');
    const due = fmt(_('due {date}'), { date: deDate(inv.dueDate) });
    return inv.daysOverdue ? `${due} · ${daysOverdue(inv.daysOverdue)}` : due;
}

export class BhInvoicesOverviewView extends Adw.Bin {
    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _scroller: Gtk.ScrolledWindow;
    declare private _kpis: BhKpiReihe;
    declare private _unreadable: Adw.PreferencesGroup;
    declare private _problem: BhLeerHinweis;
    declare private _never_sent: Adw.PreferencesGroup;
    declare private _recurring: Adw.PreferencesGroup;
    declare private _nothing_due: Adw.ActionRow;
    declare private _later: Adw.ExpanderRow;
    declare private _to_bill: Adw.PreferencesGroup;
    declare private _all_billed: Adw.ActionRow;
    declare private _presumably_paid: Adw.PreferencesGroup;
    declare private _issued: Adw.PreferencesGroup;
    declare private _none_open: Adw.ActionRow;
    declare private _paid: Adw.ExpanderRow;

    static {
        GObject.registerClass(
            {
                GTypeName: 'BhInvoicesOverviewView',
                Template,
                InternalChildren: [
                    'stack',
                    'error_page',
                    'scroller',
                    'kpis',
                    'unreadable',
                    'problem',
                    'never_sent',
                    'recurring',
                    'nothing_due',
                    'later',
                    'to_bill',
                    'all_billed',
                    'presumably_paid',
                    'issued',
                    'none_open',
                    'paid',
                ],
            },
            this,
        );
    }

    private readonly token = new LoadToken();
    private entity?: AppEntity;
    private list: OutgoingInvoiceSummary[] = [];
    private readonly neverSent: GroupRows;
    private readonly recurring: GroupRows;
    private readonly later: GroupRows;
    private readonly toBill: GroupRows;
    private readonly presumablyPaid: GroupRows;
    private readonly issued: GroupRows;
    private readonly paid: GroupRows;

    constructor() {
        super();
        this.neverSent = new GroupRows(this._never_sent);
        this.recurring = new GroupRows(this._recurring, [this._nothing_due, this._later]);
        this.later = new GroupRows(this._later);
        this.toBill = new GroupRows(this._to_bill);
        this.presumablyPaid = new GroupRows(this._presumably_paid);
        this.issued = new GroupRows(this._issued, [this._none_open, this._paid]);
        this.paid = new GroupRows(this._paid);
    }

    reload(entity: AppEntity): void {
        this.entity = entity;
        loadIntoStack<Loaded>({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('The invoices overview could not be loaded'),
            load: async () => {
                let list: OutgoingInvoiceSummary[] = [];
                const overview = await loadInvoicesOverview(entity.id, {
                    listInvoices: async () => (list = await loadOutgoingInvoices(entity.id)),
                });
                return { overview, list };
            },
            fill: ({ overview, list }) => {
                this.list = list;
                this.render(overview);
                applyScrollHook(this._scroller);
                if (process.env.STEUER_APP_DEBUG)
                    console.error(`[app] Rechnungsüberblick ok: ${overview.issued?.invoices.length ?? '–'} Rechnungen`);
            },
        });
    }

    private render({ issued, issuedProblem, recurring, unbilled, since }: InvoicesOverview): void {
        const drafts = issued?.drafts ?? [];
        this._kpis.fill(this.figures(issued ?? null, unbilled));
        this._unreadable.set_visible(!issued);
        this._problem.description = issuedProblem ?? '';
        this.fillIssued(issued?.invoices ?? [], since);
        this._issued.set_visible(Boolean(issued));
        this._never_sent.set_description(
            markup(
                issued?.sendNote ??
                    _('Issued and unpaid, but not sent from the app. Check whether the customer has the invoice.'),
            ),
        );
        this.fillRecurring(recurring);
        this.toBill.fill([...unbilled.map((w) => this.workRow(w)), ...drafts.map((d) => this.draftRow(d))]);
        this._all_billed.set_visible(unbilled.length === 0 && drafts.length === 0);
    }

    private figures(issued: IssuedOverview | null, unbilled: UnbilledWork[]): Kpi[] {
        const drafts = issued?.drafts.length ?? 0;
        const toBill: Kpi = {
            label: _('Still to bill'),
            value: hours(unbilled.reduce((s, w) => s + w.seconds, 0)),
            sub: fmt(_n('and {n} draft', 'and {n} drafts', drafts), { n: drafts }),
        };
        if (!issued) return [toBill];
        const { neverSent, overdue, open } = issued.totals;
        return [
            {
                label: _('No sending recorded'),
                value: String(neverSent),
                accent: neverSent ? 'error' : undefined,
                sub: _('issued and unpaid'),
            },
            {
                label: _('Overdue'),
                value: eur(overdue.amount),
                accent: overdue.count ? 'error' : undefined,
                sub: invoiceCount(overdue.count),
            },
            { label: _('Open'), value: eur(open.amount), sub: invoiceCount(open.count) },
            toBill,
        ];
    }

    /** Every invoice stands in the one group that says what to do about it. */
    private fillIssued(invoices: OverviewInvoice[], since: string): void {
        const rows = (of: (i: OverviewInvoice) => boolean): Gtk.Widget[] =>
            invoices.filter(of).map((i) => this.invoiceRow(i));
        const neverSent = rows((i) => i.neverSent);
        const presumablyPaid = rows((i) => i.payment === 'presumably_paid');
        const open = rows((i) => !i.neverSent && (i.payment === 'open' || i.payment === 'overdue'));
        const paid = rows((i) => i.payment === 'paid');
        this.neverSent.fill(neverSent);
        this._never_sent.set_visible(neverSent.length > 0);
        this.presumablyPaid.fill(presumablyPaid);
        this._presumably_paid.set_visible(presumablyPaid.length > 0);
        this.issued.fill(open);
        this._none_open.set_visible(open.length === 0);
        this.paid.fill(paid);
        this._paid.set_visible(paid.length > 0);
        // markup-ok: a count and a date only
        this._paid.set_subtitle(
            fmt(_('{invoices} since {date}'), { invoices: invoiceCount(paid.length), date: deDate(since) }),
        );
    }

    private fillRecurring(entries: RecurringDueEntry[]): void {
        const urgent = entries.filter((e) => e.status !== 'upcoming');
        const planned = entries.filter((e) => e.status === 'upcoming');
        this.recurring.fill(urgent.map((e) => this.recurringRow(e)));
        this._nothing_due.set_visible(urgent.length === 0);
        this.later.fill(planned.map((e) => this.recurringRow(e)));
        this._later.set_visible(planned.length > 0);
        if (planned.length === 0) return;
        // markup-ok: a count and a date only
        this._later.set_subtitle(
            fmt(_n('{n} invoice, on {date}', '{n} invoices, the first on {date}', planned.length), {
                n: planned.length,
                date: deDate(planned[0].dueDate),
            }),
        );
    }

    private invoiceRow(inv: OverviewInvoice): Gtk.Widget {
        const amount = inv.outstanding ?? inv.total;
        return new BhAmountNextRow({
            title: [inv.number ?? _('Without a number'), inv.customer].filter(Boolean).join(' · '),
            subtitle: [dateText(inv), sendText(inv)].filter(Boolean).join('\n'),
            amount: amount == null ? undefined : eur(amount),
            accent: inv.payment === 'overdue' ? 'error' : undefined,
            open: this.wayToInvoice(inv.id),
        });
    }

    private draftRow(d: OverviewDraft): Gtk.Widget {
        return new BhAmountNextRow({
            title: [_p('invoice status', 'Draft'), d.customer].filter(Boolean).join(' · '),
            subtitle: d.issueDate ? deDate(d.issueDate) : '',
            amount: d.total == null ? undefined : eur(d.total),
            open: this.wayToInvoice(d.id),
        });
    }

    /** How to open an invoice; undefined for one the back-end's own list does not have. */
    private wayToInvoice(id: string): (() => void) | undefined {
        const summary = this.list.find((i) => i.id === id);
        const { entity } = this;
        if (!summary || !entity) return undefined;
        return () => {
            const dialog = new BhRechnungDetailDialog();
            dialog.onChanged = () => this.reload(entity);
            dialog.openOver(this, entity, summary, loadCapabilities(entity.id));
        };
    }

    private recurringRow(e: RecurringDueEntry): Gtk.Widget {
        const due = fmt(_('due {date}'), { date: deDate(e.dueDate) });
        const overdue = e.status === 'overdue';
        return new BhAmountNextRow({
            title: [e.customer, e.description || e.domains.join(', ')].filter(Boolean).join(' · '),
            subtitle: [
                overdue ? `${due} · ${daysOverdue(-e.daysUntilDue)}` : due,
                fmt(_('period {from} – {to}'), { from: deDate(e.period.start), to: deDate(e.period.end) }),
            ].join('\n'),
            amount: eur(e.totals.gross),
            accent: overdue ? 'error' : undefined,
            open: () => navigateTo(this, 'rechnungen', 'rechnungen'),
        });
    }

    private workRow(w: UnbilledWork): Gtk.Widget {
        return new BhAmountNextRow({
            title: [w.customer ?? _p('receivables', 'No customer'), w.project].filter(Boolean).join(' · '),
            subtitle: [
                fmt(_n('{n} time entry', '{n} time entries', w.entries), { n: w.entries }),
                w.from === w.to ? deDate(w.from) : `${deDate(w.from)} – ${deDate(w.to)}`,
            ].join(' · '),
            amount: hours(w.seconds),
            open: () => navigateTo(this, 'zeiten'),
        });
    }

    private _onTryAgain(): void {
        if (this.entity) this.reload(this.entity);
    }
}
