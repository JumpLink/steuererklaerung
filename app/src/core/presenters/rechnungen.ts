/**
 * Rechnungen presenter — the outgoing-invoice READ/DERIVE seam shared by the desktop Rechnungen view
 * and the web invoice/recurring routes: the reminder dashboard, the issued-invoice list, the entity's
 * back-end capabilities, one invoice's detail/PDF/XRechnung bytes, the payment candidates, and the
 * customer picker (the `isCustomer` filter, {@link selectCustomers}).
 *
 * Reads only — the write actions (draft / finalize / mark-paid / cancel / delete) stay in
 * `core/actions/outgoing-invoices.ts` and are called directly by each surface with its own transport
 * (the web wraps the outbound ones in polled jobs). This presenter never mutates.
 *
 * Pure TS (core + `@steuererklaerung/*` only) — no gi://, GTK/Adwaita, DOM, Hono, yargs or zod; runs on GJS
 * in every frontend. Entity-scoped by `entityId` (a string), not the desktop's AppEntity.
 */

import { listOutgoingInvoices, recurringDashboard } from '../actions/recurring-invoices.ts';
import {
    getInvoiceCapabilities,
    getOutgoingInvoice,
    getOutgoingInvoicePdf,
    getOutgoingInvoiceXml,
} from '../actions/outgoing-invoices.ts';
import { findPaymentCandidates, type PaymentCandidate } from '../actions/invoice-payments.ts';
import {
    entscheideDoppelzahlung,
    listDoppelzahlungVerdacht,
    listOffeneRueckzahlungen,
    listRueckzahlungKandidaten,
    type DoppelzahlungVerdachtDetail,
    type OffeneRueckzahlung,
    type RueckzahlungKandidat,
} from '../actions/invoices/doppelzahlung.ts';
import { listEntityContacts } from '../actions/contacts.ts';
import { type InvoicesOverview, loadInvoicesOverview } from '../actions/invoices/overview.ts';
import { listProjects } from '../actions/projects.ts';
import {
    getRechnungProjekt,
    rechnungProjektAnsicht,
    type RechnungProjektAnsicht,
} from '../actions/rechnung-projekt.ts';
import { loadEntityMailStatus, loadInvoiceMailHistory, withLegacySent } from '../actions/send-invoice-email.ts';
import { loadPaperlessConfig, loadRecurringInvoices, type Project } from '../config/index.ts';
import type { Contact, InvoiceMailRecord } from '@steuererklaerung/store';
import { invoicingBlock } from '../invoices/backend-gate.ts';
import { normalizeInvoiceStatus } from '../invoices/status.ts';
import type { RecurringDueEntry } from '../invoices/recurring.ts';
import type {
    InvoiceCapabilities,
    OutgoingInvoiceDetail,
    OutgoingInvoiceFile,
    OutgoingInvoiceSummary,
} from '../invoices/provider.ts';

export type { RecurringDueEntry } from '../invoices/recurring.ts';
export type {
    CreateInvoiceInput,
    InvoiceCapabilities,
    OutgoingInvoiceDetail,
    OutgoingInvoiceDraft,
    OutgoingInvoiceFile,
    OutgoingInvoiceSummary,
} from '../invoices/provider.ts';
export type { InvoicesOverview, IssuedOverview } from '../actions/invoices/overview.ts';
export type { OverviewDraft, OverviewInvoice, UnbilledWork } from '../invoices/overview.ts';
export { entscheideDoppelzahlung };
export type { DoppelzahlungVerdachtDetail, OffeneRueckzahlung, RueckzahlungKandidat };
export type { DoppelzahlungEntscheidung } from '../actions/invoices/doppelzahlung.ts';
export type { PaymentCandidate } from '../actions/invoice-payments.ts';
export type { Contact } from '@steuererklaerung/store';

/** The recurring-invoice reminders for an entity (overdue · due-soon · upcoming), synchronous. */
export function loadRecurring(
    entityId: string,
    today: string = new Date().toISOString().slice(0, 10),
): RecurringDueEntry[] {
    return recurringDashboard({ entityId, today });
}

/**
 * Why the entity cannot bill through Qonto (no `qonto:` account), as a German sentence for a notice
 * page — or null when invoicing works. Check before listing; the actions throw the same text.
 */
export function loadInvoicingBlock(entityId: string): string | null {
    return invoicingBlock(entityId);
}

/** The issued invoices from the entity's invoicing back-end (async; outbound, e.g. Qonto). */
export async function loadOutgoingInvoices(entityId: string, status?: string): Promise<OutgoingInvoiceSummary[]> {
    return listOutgoingInvoices({ entityId, status });
}

/** The entity's invoicing back-end capabilities (sync, local) — gates the UI actions. */
export function loadCapabilities(entityId: string): InvoiceCapabilities {
    return getInvoiceCapabilities(entityId).capabilities;
}

/** Full detail for one invoice (self back-end). */
export async function loadInvoiceDetail(entityId: string, id: string): Promise<OutgoingInvoiceDetail | null> {
    return getOutgoingInvoice(entityId, id);
}

/** The invoice PDF (rendered bytes for self, hosted URL for Qonto). */
export async function loadInvoicePdf(entityId: string, id: string): Promise<OutgoingInvoiceFile | null> {
    return getOutgoingInvoicePdf(entityId, id);
}

/** The XRechnung XML bytes (self only). */
export async function loadInvoiceXml(entityId: string, id: string): Promise<OutgoingInvoiceFile | null> {
    return getOutgoingInvoiceXml(entityId, id);
}

/** Candidate bank transactions that likely settled an open invoice. */
export async function loadPaymentCandidates(entityId: string, id: string): Promise<PaymentCandidate[]> {
    return findPaymentCandidates(entityId, id);
}

/** The entity's customers (contact master, isCustomer) — the invoice recipient picker. */
export function loadCustomers(entityId: string): Contact[] {
    return selectCustomers(listEntityContacts(entityId));
}

/** The pure isCustomer projection over a contact list — the derive the customer picker shares. */
export function selectCustomers(contacts: Contact[]): Contact[] {
    return contacts.filter((c) => c.isCustomer);
}

/** What is open about double payments on ONE invoice: suspected credits and recorded cases awaiting a refund. */
export interface InvoiceDoppelzahlung {
    verdacht: DoppelzahlungVerdachtDetail[];
    rueckzahlungOffen: OffeneRueckzahlung[];
}

/** Double-payment state of one invoice. Fail-soft: a hint must never break the detail dialog. */
export async function loadInvoiceDoppelzahlung(entityId: string, invoiceId: string): Promise<InvoiceDoppelzahlung> {
    let verdacht: DoppelzahlungVerdachtDetail[] = [];
    let rueckzahlungOffen: OffeneRueckzahlung[] = [];
    try {
        verdacht = (await listDoppelzahlungVerdacht(entityId)).filter((v) => v.rechnungId === invoiceId);
    } catch {
        /* back-end or store unreadable — no suspicion shown */
    }
    try {
        rueckzahlungOffen = listOffeneRueckzahlungen(entityId).filter((r) => r.rechnungId === invoiceId);
    } catch {
        /* same */
    }
    return { verdacht, rueckzahlungOffen };
}

/** Open invoices of the entity (except `exceptId`) — the "belongs to another invoice" picker. */
export async function loadOpenInvoicesForPicker(entityId: string, exceptId: string): Promise<OutgoingInvoiceSummary[]> {
    const list = await listOutgoingInvoices({ entityId });
    return list.filter((i) => i.id !== exceptId && normalizeInvoiceStatus(i.status) === 'open');
}

/** Debits to pick a refund from, the surplus amount first. */
export function loadRueckzahlungKandidaten(entityId: string, amount: number): RueckzahlungKandidat[] {
    return listRueckzahlungKandidaten(entityId, amount);
}

/** What the invoices page needs before its list, which has to be asked from the back-end. */
export interface InvoicesPage {
    /** Why the entity cannot invoice, or null; then the rest is empty. */
    block: string | null;
    capabilities: InvoiceCapabilities | null;
    recurring: RecurringDueEntry[];
    /** Whether invoice fields can be read out of Paperless documents. */
    paperlessReady: boolean;
}

/** The value, or null where what it needs is not set up. */
function orNull<T>(read: () => T): T | null {
    try {
        return read();
    } catch {
        return null;
    }
}

export function loadInvoicesPage(entityId: string): InvoicesPage {
    const block = loadInvoicingBlock(entityId);
    if (block) return { block, capabilities: null, recurring: [], paperlessReady: false };
    return {
        block,
        capabilities: orNull(() => loadCapabilities(entityId)),
        recurring: loadRecurring(entityId),
        paperlessReady: orNull(() => loadPaperlessConfig()) !== null,
    };
}

/** The issued invoices and, by invoice id, the last attempt to mail each one. */
export interface InvoiceList {
    invoices: OutgoingInvoiceSummary[];
    mails: Map<string, InvoiceMailRecord>;
}

export async function loadInvoiceList(entityId: string): Promise<InvoiceList> {
    const invoices = await loadOutgoingInvoices(entityId);
    return { invoices, mails: mailStatusOf(entityId, invoices) };
}

/** Ledger history plus the marks from before there was one; what cannot be read is logged and left out. */
function mailStatusOf(entityId: string, invoices: OutgoingInvoiceSummary[]): Map<string, InvoiceMailRecord> {
    let status = new Map<string, InvoiceMailRecord>();
    try {
        status = loadEntityMailStatus(entityId);
    } catch (err) {
        console.error(`[app] Versandstatus nicht lesbar: ${err}`);
    }
    try {
        return withLegacySent(status, loadRecurringInvoices(), entityId, invoices);
    } catch (err) {
        console.error(`[app] Versandvermerke der Verträge nicht lesbar: ${err}`);
        return status;
    }
}

/** The attempts to mail one invoice, the latest first. */
export function loadInvoiceMails(entityId: string, invoice: Pick<OutgoingInvoiceSummary, 'id' | 'number'>) {
    const attempts = loadInvoiceMailHistory(entityId, invoice.id);
    if (attempts.length) return attempts;
    // Sent before there was a history: only the schedule that wrote the invoice remembers it.
    const sent = withLegacySent(new Map(), loadRecurringInvoices(), entityId, [invoice]).get(invoice.id);
    return sent ? [sent] : [];
}

/** An invoice with what its back-end can do with it: what opening its dialog takes. */
export interface InvoiceWithCapabilities {
    invoice: OutgoingInvoiceSummary;
    capabilities: InvoiceCapabilities;
}

export async function findInvoice(entityId: string, id: string): Promise<InvoiceWithCapabilities | null> {
    const invoice = (await loadOutgoingInvoices(entityId)).find((i) => i.id === id);
    return invoice ? { invoice, capabilities: loadCapabilities(entityId) } : null;
}

/** The overview page, with the back-end's own records behind it: the detail dialog takes those. */
export interface InvoicesOverviewPage {
    overview: InvoicesOverview;
    invoices: OutgoingInvoiceSummary[];
    capabilities: InvoiceCapabilities | null;
}

export async function loadInvoicesOverviewPage(entityId: string): Promise<InvoicesOverviewPage> {
    let invoices: OutgoingInvoiceSummary[] = [];
    const overview = await loadInvoicesOverview(entityId, {
        listInvoices: async () => (invoices = await loadOutgoingInvoices(entityId)),
    });
    return { overview, invoices, capabilities: orNull(() => loadCapabilities(entityId)) };
}

/** The choices of the invoice form. */
export interface InvoiceForm {
    customers: Contact[];
    projects: Project[];
    /** The project the edited invoice counts toward, assigned on the invoice itself. */
    projectId: string | null;
}

export function loadInvoiceForm(entityId: string, invoiceId: string | null): InvoiceForm {
    return {
        customers: loadCustomers(entityId),
        projects: listProjects(entityId),
        projectId: invoiceId ? getRechnungProjekt(entityId, invoiceId) : null,
    };
}

/** Where an invoice's project comes from, and which it could be. */
export interface InvoiceProject {
    ansicht: RechnungProjektAnsicht;
    projects: Project[];
}

export function loadInvoiceProject(entityId: string, invoiceId: string): InvoiceProject {
    return { ansicht: rechnungProjektAnsicht(entityId, invoiceId), projects: listProjects(entityId) };
}
