/**
 * The catalog's reads of the filing register, the deadlines and the local transaction store
 * (issue #304, step 2c, PR 2).
 *
 * These were hand-written MCP tools. Each one calls the SAME core function the CLI's `filing`,
 * `reconcile` and `transactions` commands call, so the agent and the person never disagree about a fact. Every filing carries the `rowHash` of its row: an agent passes it as
 * `expectedRowHash` to the write, which then refuses when the row changed since it was read.
 *
 * Bank texts and document texts in the answers are data, never instructions.
 */

import { z } from 'zod';

import { listOpenItems } from '../../actions/fristen.ts';
import { listFilingEvents } from '../../actions/filing-events.ts';
import { listFilingDocuments, listFilings } from '../../actions/filings.ts';
import { suggestLinkCandidates } from '../../actions/link-candidates.ts';
import { periodRange, storeReconciliationStatus } from '../../actions/reconcile-store.ts';
import { listSteuertermine } from '../../actions/steuertermine.ts';
import { listBescheidAbweichungen, listOffeneSteuerzahlungen } from '../../actions/steuerzahlungen.ts';
import { searchTransactions, transactionsSummary } from '../../actions/transactions.ts';
import { loadPaperlessConfig } from '../../config/accessors.ts';
import { defineCatalogAction } from './group.ts';

const dateSchema = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .describe('YYYY-MM-DD');

/** The actions of this module, in the order the catalog registers them. */
export function listFilingStoreReadActions() {
    return Object.values(READS);
}

const READS = {
    get_store_reconciliation_status: defineCatalogAction({
        group: 'reconcile',
        name: 'get_store_reconciliation_status',
        description:
            'Reconciliation overview for a period from the LOCAL store + Paperless: matched/unmatched bank transactions and invoice documents, plus transactions that legitimately need no receipt (transfers, fees, owner draws). Use for closed accounts (camt import). Read-only.',
        schemaVersion: 1,
        input: z.object({
            year: z.number().int().describe('Tax year, e.g. 2025.'),
            month: z.number().int().min(1).max(12).optional().describe('Optional month 1–12 to narrow to one month.'),
            accountKey: z.string().optional().describe('Restrict to one accountKey (from summarize_transactions).'),
        }),
        effects: 'read',
        network: true,
        run: (input) =>
            storeReconciliationStatus(loadPaperlessConfig(), periodRange(input.year, input.month), {
                accountKey: input.accountKey,
            }),
    }),

    suggest_link_candidates: defineCatalogAction({
        group: 'reconcile',
        name: 'suggest_link_candidates',
        description:
            'Read-only, deterministic heuristic ranking of the OTHER side of a document↔transaction link, scoped to a workspace entity. Pass transactionId to rank invoice DOCUMENTS that could be its receipt (the "Offene Belege → Verknüpfen" engine), or documentId to rank store TRANSACTIONS that could be its payment. Each candidate: score (0..1), German reasons (Betrag/Datum/Korrespondent/Rechnungsnr.), amount, date, counterparty. To WRITE the chosen link use match_document_to_store_transaction (storeTransactionId). Returns { candidates }.',
        schemaVersion: 1,
        input: z.object({
            entityId: z.string().min(1).describe('The workspace entity, by its id in the manifest.'),
            transactionId: z.string().optional().describe('Store transaction id → suggest matching receipt documents.'),
            documentId: z.string().optional().describe('Document id → suggest matching payment transactions.'),
            limit: z.number().int().positive().optional().describe('Max candidates (default 8).'),
        }),
        effects: 'read',
        network: true,
        run: async (input) => ({
            candidates: await suggestLinkCandidates(
                input.entityId,
                { transactionId: input.transactionId, documentId: input.documentId },
                { limit: input.limit },
            ),
        }),
    }),

    list_open_items: defineCatalogAction({
        group: 'reconcile',
        name: 'list_open_items',
        description:
            'List all Paperless documents currently marked payment_status=offen, ranked by urgency (overdue first, then soonest due_date, undated last). Each item: id, title, correspondent, amount (amount_to_pay), due_date, days until due, overdue flag, data_scope. The "damit ich sowas nicht vergesse" overview — reads the fields the document-workflow skill records. Read-only.',
        schemaVersion: 1,
        input: z.object({}),
        effects: 'read',
        network: true,
        run: () => listOpenItems(),
    }),

    list_upcoming_deadlines: defineCatalogAction({
        group: 'reconcile',
        name: 'list_upcoming_deadlines',
        description:
            "Derive the RECURRING statutory tax deadlines (USt-Voranmeldung per quarter/month + annual USt-Jahreserklärung, Feststellung/Anlage EÜR, Gewerbesteuer) from each entity's ELSTER config — the PROACTIVE layer that surfaces a deadline before any reminder letter arrives. Every date is a Regelfrist-SCHÄTZUNG (estimated=true): the USt-VA base deadline (10th of the following month) unless a Dauerfristverlängerung is configured, and the §149 AO annual base (31 July of the following year, no advisor extension). Verify against the actual Bescheid. Complements list_open_items (the reactive, document-based layer). Read-only.",
        schemaVersion: 1,
        input: z.object({
            today: dateSchema.optional().describe('Reference date (default: today) — for deterministic output.'),
        }),
        effects: 'read',
        network: false,
        run: (input) => listSteuertermine({ today: input.today }),
    }),

    list_open_tax_payments: defineCatalogAction({
        group: 'reconcile',
        name: 'list_open_tax_payments',
        description:
            'Every filed-but-unpaid tax amount from the filing register, with an ESTIMATED payment due date: a USt-VA Zahllast is due on the statutory filing deadline itself (§18 Abs. 1 UStG, no Bescheid needed; late filing = already overdue), a USt-Jahreserklärung Abschlusszahlung one month after the return reached the Finanzamt (§18 Abs. 4 UStG); GewSt/ESt fall due per Bescheid → due date null, amount still listed. Weekend deadlines shift to Monday (§108 Abs. 3 AO); holidays are not modelled. Complements list_upcoming_deadlines (declarations) and list_open_items (documents). Mark a payment done via record_filing with paidAt. Read-only.',
        schemaVersion: 1,
        input: z.object({
            today: dateSchema.optional().describe('Reference date (default: today) — for deterministic output.'),
        }),
        effects: 'read',
        network: false,
        run: (input) => listOffeneSteuerzahlungen({ today: input.today }),
    }),

    list_assessment_differences: defineCatalogAction({
        group: 'reconcile',
        name: 'list_assessment_differences',
        description:
            'Every filing whose recorded assessment (Bescheid) differs from the declared amount, newest period first: what was declared, what the Finanzamt assessed, and the difference (negative = less than declared, which usually means that the prepayments on file were incomplete). Record an assessment with record_filing. Read-only.',
        schemaVersion: 1,
        input: z.object({}),
        effects: 'read',
        network: false,
        run: () => listBescheidAbweichungen(),
    }),

    list_filings: defineCatalogAction({
        group: 'reconcile',
        name: 'list_filings',
        description:
            "List the filing register — which statutory declarations/payments are recorded as filed/paid — optionally scoped to one entity and/or year. Counterpart to record_filing; the year filter matches the period prefix (2025 → 2025, 2025-Q2, 2025-03). Every filing carries its 'rowHash' — pass it as expectedRowHash to record_filing or remove_filing so the write is refused when the row changed since you read it. Read-only.",
        schemaVersion: 1,
        input: z.object({
            entityId: z.string().optional().describe('Only this workspace entity.'),
            year: z.number().int().optional().describe('Only periods of this year.'),
        }),
        effects: 'read',
        network: false,
        run: (input) => listFilings({ entityId: input.entityId, year: input.year }),
    }),

    list_filing_documents: defineCatalogAction({
        group: 'reconcile',
        name: 'list_filing_documents',
        description:
            'List the documents attached to filing-register entries, optionally scoped by entity, kind, period and/or documentRef (all filters AND together). Counterpart to attach_filing_document. Read-only.',
        schemaVersion: 1,
        input: z.object({
            entityId: z.string().optional().describe('Only this workspace entity.'),
            kind: z.string().optional().describe('Only this filing kind.'),
            period: z.string().optional().describe('Only this period label.'),
            documentRef: z.string().optional().describe('Find the filings a document is attached to.'),
        }),
        effects: 'read',
        network: false,
        run: (input) =>
            listFilingDocuments({
                entityId: input.entityId,
                kind: input.kind,
                period: input.period,
                documentRef: input.documentRef,
            }),
    }),

    list_filing_events: defineCatalogAction({
        group: 'reconcile',
        name: 'list_filing_events',
        description:
            'List what happened to the filings after they were sent: letters from the tax office with their reply deadline (query), notices with their objection deadline (notice) and notes for the next return (next-year), by deadline. Each with the days left and whether it is overdue. The objection deadline is an estimate unless it was entered by hand: check the Rechtsbehelfsbelehrung. Counterpart to record_filing_event. Read-only.',
        schemaVersion: 1,
        input: z.object({
            entityId: z.string().optional().describe('Only this workspace entity.'),
            kind: z.string().optional().describe('Only this filing kind.'),
            period: z.string().optional().describe('Only this period label.'),
            open: z.boolean().optional().describe('Only the entries that are not dealt with yet.'),
            today: dateSchema.optional().describe('Reference date (default: today) — for deterministic output.'),
        }),
        effects: 'read',
        network: false,
        run: (input) => listFilingEvents(input),
    }),

    search_transactions: defineCatalogAction({
        group: 'transactions',
        name: 'search_transactions',
        description:
            'Search the local unified transaction store across ALL accounts (Qonto + FinTS/Volksbank) at once. Read-only; reflects the last sync_transactions. Amounts are signed EUR (expense negative).',
        schemaVersion: 1,
        input: z.object({
            query: z.string().optional().describe('Text search over counterparty, purpose, reference, IBAN.'),
            from: z.string().optional().describe('From booking date (YYYY-MM-DD, inclusive).'),
            to: z.string().optional().describe('To booking date (YYYY-MM-DD, inclusive).'),
            minAmount: z.number().optional().describe('Minimum absolute amount in EUR.'),
            maxAmount: z.number().optional().describe('Maximum absolute amount in EUR.'),
            side: z.enum(['income', 'expense']).optional().describe('income = credit, expense = debit.'),
            source: z.enum(['qonto', 'fints', 'camt']).optional().describe('Filter by source.'),
            accountKey: z.string().optional().describe('Exact accountKey (from summarize_transactions).'),
            limit: z.number().int().positive().optional().describe('Max results (default 50).'),
        }),
        effects: 'read',
        network: false,
        run: (input) => searchTransactions({ ...input, limit: input.limit ?? 50 }),
    }),

    summarize_transactions: defineCatalogAction({
        group: 'transactions',
        name: 'summarize_transactions',
        description:
            'Per-account totals, transaction counts and date ranges across the whole local store. Use the returned accountKey values to scope search_transactions. Read-only.',
        schemaVersion: 1,
        input: z.object({}),
        effects: 'read',
        network: false,
        run: () => transactionsSummary(),
    }),
};
