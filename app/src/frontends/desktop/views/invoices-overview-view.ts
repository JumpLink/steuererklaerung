/**
 * <BhInvoicesOverviewView> — the "Overview" tab of the invoices hub (issue #330).
 *
 * One page per entity: issued but never sent, the next recurring invoices, work on no invoice yet,
 * invoices the bank shows as paid, and what is owed. Every invoice stands in one group only, the one
 * that says what to do about it. Read-only: a row opens the invoice or the view that can act.
 */

import Adw from '@girs/adw-1';
import Gtk from '@girs/gtk-4.0';
import GObject from '@girs/gobject-2.0';

import Template from './invoices-overview-view.blp';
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
import { type NavViewId, navigateTo } from '../nav.ts';
import { BhRechnungDetailDialog } from './rechnung-detail-dialog.ts';
import { LoadToken, amountLabel, applyScrollHook, emptyState, loadIntoStack, markup } from './util.ts';
import { BhKpiReihe } from './kpi-reihe.ts';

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
    declare private _content_box: Gtk.Box;

    static {
        GObject.registerClass(
            {
                GTypeName: 'BhInvoicesOverviewView',
                Template,
                InternalChildren: ['stack', 'error_page', 'scroller', 'content_box'],
            },
            this,
        );
    }

    private readonly token = new LoadToken();
    private entity?: AppEntity;
    private list: OutgoingInvoiceSummary[] = [];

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

    private render(o: InvoicesOverview): void {
        for (let c = this._content_box.get_first_child(); c; c = this._content_box.get_first_child())
            this._content_box.remove(c);
        this._content_box.append(this.kpis(o));
        const groups = [
            o.issued ? this.neverSentGroup(o.issued) : this.unreadableGroup(o.issuedProblem ?? ''),
            this.recurringGroup(o.recurring),
            this.toBillGroup(o.unbilled, o.issued?.drafts ?? []),
            o.issued ? this.presumablyPaidGroup(o.issued) : null,
            o.issued ? this.issuedGroup(o.issued, o.since) : null,
        ];
        for (const g of groups) if (g) this._content_box.append(g);
    }

    private kpis(o: InvoicesOverview): Gtk.Widget {
        const t = o.issued?.totals;
        const seconds = o.unbilled.reduce((s, w) => s + w.seconds, 0);
        const drafts = o.issued?.drafts.length ?? 0;
        return new BhKpiReihe().fill([
            ...(t
                ? [
                      {
                          label: _('No sending recorded'),
                          value: String(t.neverSent),
                          accent: t.neverSent ? ('error' as const) : undefined,
                          sub: _('issued and unpaid'),
                      },
                      {
                          label: _('Overdue'),
                          value: eur(t.overdue.amount),
                          accent: t.overdue.count ? ('error' as const) : undefined,
                          sub: invoiceCount(t.overdue.count),
                      },
                      { label: _('Open'), value: eur(t.open.amount), sub: invoiceCount(t.open.count) },
                  ]
                : []),
            {
                label: _('Still to bill'),
                value: hours(seconds),
                sub: fmt(_n('and {n} draft', 'and {n} drafts', drafts), { n: drafts }),
            },
        ]);
    }

    private unreadableGroup(problem: string): Gtk.Widget {
        const group = new Adw.PreferencesGroup({ title: _('Issued invoices') });
        group.add(
            emptyState({
                icon: 'dialog-warning-symbolic',
                title: _('Invoices not available'),
                description: problem,
                action: { label: _('Try again'), run: () => this.entity && this.reload(this.entity) },
            }),
        );
        return group;
    }

    private neverSentGroup(issued: IssuedOverview): Gtk.Widget | null {
        const rows = issued.invoices.filter((i) => i.neverSent);
        if (rows.length === 0) return null;
        const group = new Adw.PreferencesGroup({
            title: _('No sending recorded'),
            description: markup(
                issued.sendNote ??
                    _('Issued and unpaid, but not sent from the app. Check whether the customer has the invoice.'),
            ),
        });
        for (const inv of rows) group.add(this.invoiceRow(inv));
        return group;
    }

    private presumablyPaidGroup(issued: IssuedOverview): Gtk.Widget | null {
        const rows = issued.invoices.filter((i) => i.payment === 'presumably_paid');
        if (rows.length === 0) return null;
        const group = new Adw.PreferencesGroup({
            title: _('Presumably already paid'),
            description: _('The bank shows the full amount, but the invoice still counts as unpaid. Mark it as paid.'),
        });
        for (const inv of rows) group.add(this.invoiceRow(inv));
        return group;
    }

    private issuedGroup(issued: IssuedOverview, since: string): Gtk.Widget {
        const group = new Adw.PreferencesGroup({ title: _('Sent and paid') });
        const open = issued.invoices.filter((i) => !i.neverSent && (i.payment === 'open' || i.payment === 'overdue'));
        const paid = issued.invoices.filter((i) => i.payment === 'paid');
        for (const inv of open) group.add(this.invoiceRow(inv));
        if (open.length === 0)
            group.add(new Adw.ActionRow({ title: _('No sent invoice is open'), cssClasses: ['dim-label'] }));
        if (paid.length) {
            const expander = new Adw.ExpanderRow({
                title: _p('invoice status', 'Paid'),
                // markup-ok: a count and a date only
                subtitle: fmt(_('{invoices} since {date}'), {
                    invoices: invoiceCount(paid.length),
                    date: deDate(since),
                }),
            });
            for (const inv of paid) expander.add_row(this.invoiceRow(inv));
            group.add(expander);
        }
        return group;
    }

    private invoiceRow(inv: OverviewInvoice): Adw.ActionRow {
        const row = new Adw.ActionRow({
            title: markup([inv.number ?? _('Without a number'), inv.customer].filter(Boolean).join(' · ')),
            subtitle: markup([dateText(inv), sendText(inv)].filter(Boolean).join('\n')),
            subtitleLines: 0,
        });
        const amount = inv.outstanding ?? inv.total;
        if (amount != null)
            row.add_suffix(amountLabel(eur(amount), { accent: inv.payment === 'overdue' ? 'error' : undefined }));
        this.opensInvoice(row, inv.id);
        return row;
    }

    private opensInvoice(row: Adw.ActionRow, id: string): void {
        const summary = this.list.find((i) => i.id === id);
        if (!summary) return;
        this.leadsOn(row, () => {
            const { entity } = this;
            if (!entity) return;
            const dialog = new BhRechnungDetailDialog();
            dialog.onChanged = () => this.reload(entity);
            dialog.open(this, entity, summary, loadCapabilities(entity.id));
        });
    }

    private leadsOn(row: Adw.ActionRow, run: () => void): void {
        row.add_suffix(new Gtk.Image({ iconName: 'go-next-symbolic', cssClasses: ['dim-label'] }));
        row.set_activatable(true);
        row.connect('activated', run);
    }

    private leadsTo(row: Adw.ActionRow, view: NavViewId, tab?: string): void {
        this.leadsOn(row, () => navigateTo(this, view, tab));
    }

    private recurringGroup(entries: RecurringDueEntry[]): Gtk.Widget {
        const group = new Adw.PreferencesGroup({ title: _('Next recurring invoices') });
        const urgent = entries.filter((e) => e.status !== 'upcoming');
        const planned = entries.filter((e) => e.status === 'upcoming');
        for (const e of urgent) group.add(this.recurringRow(e));
        if (urgent.length === 0)
            group.add(new Adw.ActionRow({ title: _('Nothing is due soon'), cssClasses: ['dim-label'] }));
        if (planned.length) {
            const expander = new Adw.ExpanderRow({
                title: _('Later'),
                // markup-ok: a count and a date only
                subtitle: fmt(_n('{n} invoice, on {date}', '{n} invoices, the first on {date}', planned.length), {
                    n: planned.length,
                    date: deDate(planned[0].dueDate),
                }),
            });
            for (const e of planned) expander.add_row(this.recurringRow(e));
            group.add(expander);
        }
        return group;
    }

    private recurringRow(e: RecurringDueEntry): Adw.ActionRow {
        const due = fmt(_('due {date}'), { date: deDate(e.dueDate) });
        const row = new Adw.ActionRow({
            title: markup([e.customer, e.description || e.domains.join(', ')].filter(Boolean).join(' · ')),
            subtitle: markup(
                [
                    e.status === 'overdue' ? `${due} · ${daysOverdue(-e.daysUntilDue)}` : due,
                    fmt(_('period {from} – {to}'), { from: deDate(e.period.start), to: deDate(e.period.end) }),
                ].join('\n'),
            ),
            subtitleLines: 0,
        });
        row.add_suffix(amountLabel(eur(e.totals.gross), { accent: e.status === 'overdue' ? 'error' : undefined }));
        this.leadsTo(row, 'rechnungen', 'rechnungen');
        return row;
    }

    private toBillGroup(work: UnbilledWork[], drafts: OverviewDraft[]): Gtk.Widget {
        const group = new Adw.PreferencesGroup({
            title: _('Still to bill'),
            description: _('Recorded time that is on no invoice, and drafts that are not issued yet.'),
        });
        if (work.length === 0 && drafts.length === 0)
            group.add(new Adw.ActionRow({ title: _('Everything is billed'), cssClasses: ['dim-label'] }));
        for (const w of work) group.add(this.workRow(w));
        for (const d of drafts) {
            const row = new Adw.ActionRow({
                title: markup([_p('invoice status', 'Draft'), d.customer].filter(Boolean).join(' · ')),
                subtitle: markup(d.issueDate ? deDate(d.issueDate) : ''),
            });
            if (d.total != null) row.add_suffix(amountLabel(eur(d.total)));
            this.opensInvoice(row, d.id);
            group.add(row);
        }
        return group;
    }

    private workRow(w: UnbilledWork): Adw.ActionRow {
        const row = new Adw.ActionRow({
            title: markup([w.customer ?? _p('receivables', 'No customer'), w.project].filter(Boolean).join(' · ')),
            subtitle: markup(
                [
                    fmt(_n('{n} time entry', '{n} time entries', w.entries), { n: w.entries }),
                    w.from === w.to ? deDate(w.from) : `${deDate(w.from)} – ${deDate(w.to)}`,
                ].join(' · '),
            ),
        });
        row.add_suffix(amountLabel(hours(w.seconds)));
        this.leadsTo(row, 'zeiten');
        return row;
    }
}
