/**
 * One picture of an entity's invoicing (issue #330): what went out, what is billed next, what work is
 * on no invoice yet, and what is still owed. Pure: the action layer (`actions/invoices/overview.ts`)
 * loads the parts, this module decides what stands out.
 */

import type { InvoiceMailRecord, TimeEntry } from '@steuererklaerung/store';

import type { Project } from '../config/schema/project.ts';
import { localDay } from '../lib/dates.ts';
import { type Forderungen, tageZwischen } from './forderungen.ts';
import type { OutgoingInvoiceSummary } from './provider.ts';
import { normalizeInvoiceStatus } from './status.ts';

/** `none`: the app knows of no sending, which is not proof that none happened (post, back-end UI). */
export type SendState = 'sent' | 'failed' | 'none';

/** `presumably_paid`: the bank shows the money, the back-end still calls the invoice unpaid. */
export type PaymentState = 'overdue' | 'open' | 'presumably_paid' | 'paid';

export interface OverviewInvoice {
    id: string;
    number: string | null;
    customer: string | null;
    issueDate: string | null;
    dueDate: string | null;
    total: number | null;
    currency: string;
    payment: PaymentState;
    /** What is still owed after matched partial payments; null when nothing is. */
    outstanding: number | null;
    /** Days past the due date; null when it is not overdue. */
    daysOverdue: number | null;
    send: {
        state: SendState;
        /** ISO timestamp of the last sending, or of the last failed attempt. */
        at: string | null;
        to: string[];
        error: string | null;
    };
    /** Issued and still owed, but the app knows of no sending. */
    neverSent: boolean;
}

export interface OverviewDraft {
    id: string;
    customer: string | null;
    issueDate: string | null;
    total: number | null;
    currency: string;
}

/** Finished billable work of one customer and project that is on no invoice and on no draft. */
export interface UnbilledWork {
    contactId: string | null;
    customer: string | null;
    projectId: string | null;
    project: string;
    entries: number;
    seconds: number;
    /** First and last day worked (YYYY-MM-DD). */
    from: string;
    to: string;
}

export interface InvoiceSendings {
    /** The last sending that worked, per invoice id. */
    sent: ReadonlyMap<string, InvoiceMailRecord>;
    /** The last attempt that failed, per invoice id. */
    failed: ReadonlyMap<string, InvoiceMailRecord>;
}

/** Split the attempts (newest first): a failed second attempt does not undo a sending. */
export function sendingsByInvoice(attempts: readonly InvoiceMailRecord[]): {
    sent: Map<string, InvoiceMailRecord>;
    failed: Map<string, InvoiceMailRecord>;
} {
    const sent = new Map<string, InvoiceMailRecord>();
    const failed = new Map<string, InvoiceMailRecord>();
    for (const a of attempts) {
        const into = a.result === 'sent' ? sent : failed;
        if (!into.has(a.invoiceId)) into.set(a.invoiceId, a);
    }
    return { sent, failed };
}

function sendOf(id: string, sendings: InvoiceSendings): OverviewInvoice['send'] {
    const sent = sendings.sent.get(id);
    if (sent) return { state: 'sent', at: sent.at, to: sent.to, error: null };
    const failed = sendings.failed.get(id);
    if (failed) return { state: 'failed', at: failed.at, to: failed.to, error: failed.error };
    return { state: 'none', at: null, to: [], error: null };
}

const ATTENTION: Record<PaymentState, number> = { overdue: 0, open: 1, presumably_paid: 2, paid: 3 };

/**
 * The issued invoices: every one that is not settled, and the paid ones issued since `since`. What
 * needs a look comes first, then the newest. Drafts, cancelled invoices and credit notes are left out.
 */
export function overviewInvoices(
    list: readonly OutgoingInvoiceSummary[],
    receivables: Forderungen,
    sendings: InvoiceSendings,
    since: string,
): OverviewInvoice[] {
    const open = new Map(receivables.posten.map((p) => [p.rechnungId, p]));
    const covered = new Set(receivables.vermutlichBezahlt.map((r) => r.rechnungId));
    const rows: OverviewInvoice[] = [];
    for (const inv of list) {
        const status = normalizeInvoiceStatus(inv.status);
        if ((status !== 'open' && status !== 'paid') || (inv.total != null && inv.total <= 0)) continue;
        if (status === 'paid' && inv.issueDate && inv.issueDate < since) continue;
        const owed = status === 'open' && !covered.has(inv.id);
        const past = owed && inv.dueDate ? tageZwischen(inv.dueDate, receivables.heute) : 0;
        const payment: PaymentState =
            status === 'paid' ? 'paid' : !owed ? 'presumably_paid' : past > 0 ? 'overdue' : 'open';
        const send = sendOf(inv.id, sendings);
        rows.push({
            id: inv.id,
            number: inv.number,
            customer: inv.customerName,
            issueDate: inv.issueDate,
            dueDate: inv.dueDate,
            total: inv.total,
            currency: inv.currency ?? 'EUR',
            payment,
            outstanding: owed ? (open.get(inv.id)?.offen ?? inv.total) : null,
            daysOverdue: past > 0 ? past : null,
            send,
            neverSent: owed && send.state !== 'sent',
        });
    }
    return rows.sort(
        (a, b) =>
            Number(b.neverSent) - Number(a.neverSent) ||
            ATTENTION[a.payment] - ATTENTION[b.payment] ||
            (b.daysOverdue ?? 0) - (a.daysOverdue ?? 0) ||
            (b.issueDate ?? '').localeCompare(a.issueDate ?? '') ||
            (b.number ?? '').localeCompare(a.number ?? ''),
    );
}

/** The drafts: work that is written down but not issued. Oldest first. */
export function overviewDrafts(list: readonly OutgoingInvoiceSummary[]): OverviewDraft[] {
    return list
        .filter((inv) => normalizeInvoiceStatus(inv.status) === 'draft')
        .map((inv) => ({
            id: inv.id,
            customer: inv.customerName,
            issueDate: inv.issueDate,
            total: inv.total,
            currency: inv.currency ?? 'EUR',
        }))
        .sort((a, b) => (a.issueDate ?? '').localeCompare(b.issueDate ?? ''));
}

/**
 * Open time per customer and project, the longest-waiting first. There is no amount: the app stores no
 * hourly rate, so any figure would be invented.
 */
export function unbilledWork(
    entries: readonly TimeEntry[],
    projects: readonly Pick<Project, 'id' | 'name' | 'contactId'>[],
    customers: ReadonlyMap<string, string>,
): UnbilledWork[] {
    const groups = new Map<string, UnbilledWork>();
    for (const e of entries) {
        const project = projects.find((p) => p.id === e.projectId);
        const contactId = e.contactId ?? project?.contactId ?? null;
        const label = project?.name ?? e.project;
        const key = JSON.stringify([contactId, project?.id ?? label.trim().toLowerCase()]);
        const day = localDay(e.startedAt);
        const g = groups.get(key) ?? {
            contactId,
            customer: contactId ? (customers.get(contactId) ?? null) : null,
            projectId: project?.id ?? null,
            project: label,
            entries: 0,
            seconds: 0,
            from: day,
            to: day,
        };
        g.entries += 1;
        g.seconds += e.durationSeconds ?? 0;
        if (day < g.from) g.from = day;
        if (day > g.to) g.to = day;
        groups.set(key, g);
    }
    return [...groups.values()].sort((a, b) => a.from.localeCompare(b.from) || a.project.localeCompare(b.project));
}
