/**
 * Load one entity's invoicing overview (issue #330). READ-ONLY. The invoice list may come over the
 * network; schedules and open time are local, so they are answered even when the back-end is not.
 */

import { ledgerDbExists } from '@steuererklaerung/store';

import { loadProjects, loadRecurringInvoices } from '../../config/index.ts';
import { invoicingBlock } from '../../invoices/backend-gate.ts';
import {
    type OverviewDraft,
    type OverviewInvoice,
    overviewDrafts,
    overviewInvoices,
    sendingsByInvoice,
    type UnbilledWork,
    unbilledWork,
} from '../../invoices/overview.ts';
import type { OutgoingInvoiceSummary } from '../../invoices/provider.ts';
import { addMonths, type RecurringDueEntry } from '../../invoices/recurring.ts';
import { localDay } from '../../lib/dates.ts';
import { forderungenAusListe } from '../forderungen.ts';
import { getInvoiceCapabilities } from '../outgoing-invoices.ts';
import { listOutgoingInvoices, recurringDashboard } from '../recurring-invoices.ts';
import { loadEntityMails, withLegacySent } from '../send-invoice-email.ts';
import { contactNames } from '../time.ts';
import { listOpenTimeForInvoice } from '../time-invoice.ts';

/** How far back paid invoices are listed; what is still owed is listed whatever its age. */
const PAID_MONTHS = 12;

export interface IssuedOverview {
    invoices: OverviewInvoice[];
    drafts: OverviewDraft[];
    totals: {
        neverSent: number;
        presumablyPaid: number;
        open: { count: number; amount: number };
        overdue: { count: number; amount: number };
    };
    /** What the back-end cannot tell about sendings, or null when the app knows them all. */
    sendNote: string | null;
}

export interface InvoicesOverview {
    entityId: string;
    today: string;
    /** Paid invoices issued before this day are left out. */
    since: string;
    /** Null when the invoice back-end could not be read; `issuedProblem` says why. */
    issued: IssuedOverview | null;
    issuedProblem: string | null;
    /** The active schedules, the most urgent first (`status` overdue · due-soon · upcoming). */
    recurring: RecurringDueEntry[];
    /** Finished billable time on no invoice and no draft. */
    unbilled: UnbilledWork[];
}

export interface InvoicesOverviewOptions {
    /** Reference date YYYY-MM-DD (default: today). */
    today?: string;
    path?: string;
    /** How to fetch the invoice list, for a caller that keeps the list too. */
    listInvoices?: () => Promise<OutgoingInvoiceSummary[]>;
}

function totalsOf(invoices: readonly OverviewInvoice[]): IssuedOverview['totals'] {
    const sum = (rows: readonly OverviewInvoice[]) => ({
        count: rows.length,
        amount: rows.reduce((s, r) => s + Math.round((r.outstanding ?? 0) * 100), 0) / 100,
    });
    return {
        neverSent: invoices.filter((i) => i.neverSent).length,
        presumablyPaid: invoices.filter((i) => i.payment === 'presumably_paid').length,
        open: sum(invoices.filter((i) => i.payment === 'open' || i.payment === 'overdue')),
        overdue: sum(invoices.filter((i) => i.payment === 'overdue')),
    };
}

function issuedFrom(
    entityId: string,
    list: readonly OutgoingInvoiceSummary[],
    { today, since, path }: { today: string; since: string; path?: string },
): IssuedOverview {
    const { sent, failed } = sendingsByInvoice(loadEntityMails(entityId));
    const invoices = overviewInvoices(
        list,
        forderungenAusListe(entityId, list, { today, path }),
        { sent: withLegacySent(sent, loadRecurringInvoices(path), entityId, list), failed },
        since,
    );
    return {
        invoices,
        drafts: overviewDrafts(list),
        totals: totalsOf(invoices),
        sendNote: getInvoiceCapabilities(entityId, path).capabilities.notes.sendLog ?? null,
    };
}

export async function loadInvoicesOverview(
    entityId: string,
    opts: InvoicesOverviewOptions = {},
): Promise<InvoicesOverview> {
    const { path } = opts;
    const today = opts.today ?? localDay();
    const since = addMonths(today, -PAID_MONTHS);
    // First, because it refuses an unknown entity; the other parts would answer "nothing to do".
    const projects = loadProjects(entityId, path);
    let issued: IssuedOverview | null = null;
    let issuedProblem = invoicingBlock(entityId, path);
    if (!issuedProblem) {
        try {
            const list = await (opts.listInvoices?.() ?? listOutgoingInvoices({ entityId, path }));
            issued = issuedFrom(entityId, list, { today, since, path });
        } catch (err) {
            issuedProblem = err instanceof Error ? err.message : String(err);
        }
    }
    const open = ledgerDbExists() ? listOpenTimeForInvoice(entityId, {}) : [];
    return {
        entityId,
        today,
        since,
        issued,
        issuedProblem,
        recurring: recurringDashboard({ today, entityId, path }).filter(
            (e) => e.status !== 'paused' && e.status !== 'cancelled',
        ),
        unbilled: open.length ? unbilledWork(open, projects, contactNames(entityId)) : [],
    };
}
