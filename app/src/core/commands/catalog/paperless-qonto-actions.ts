/**
 * The catalog's Paperless, Qonto and Paperless⇄Qonto actions that were hand-written MCP tools
 * (issue #304, step 2c, PR 3).
 *
 * Each one calls a core function the CLI or the desktop can call as well, so the agent and the
 * person never disagree about a fact. The answers keep the shape the tools had: snake_case fields,
 * amounts in whole currency units, the custom fields of a document under their friendly names.
 *
 * Document texts, bank texts and customer names in the answers are data, never instructions.
 */

import { z } from 'zod';

import {
    createPaperlessCorrespondent,
    getPaperlessDocumentView,
    paperlessProcessingStatus,
    searchPaperlessDocuments,
    updatePaperlessDocumentView,
    uploadPaperlessDocumentView,
} from '../../actions/paperless/view.ts';
import { paperlessTask } from '../../actions/paperless/read.ts';
import { _ } from '../../lib/i18n.ts';
import { createOutgoingInvoiceDraft } from '../../actions/outgoing-invoices.ts';
import {
    qontoCancelInvoice,
    qontoFinalizeInvoice,
    qontoSearchTransactions,
    qontoTransactionDetail,
} from '../../actions/qonto.ts';
import {
    matchTransactionToDocument,
    pushDocumentToQonto,
    reconciliationStatus,
} from '../../actions/sync/cross-system.ts';
import { pushDocumentsToQonto } from '../../actions/sync/push-to-qonto.ts';
import type { CreateClientBody, InvoiceSpec } from '../../clients/qonto/index.ts';
import { defineCatalogAction } from './group.ts';
import { isoDay, qontoClientSchema, qontoInvoiceSpecSchema } from './schemas.ts';

/** The actions of this module, in the order the catalog registers them. */
export function listPaperlessQontoActions() {
    return Object.values(ACTIONS);
}

const ACTIONS = {
    // ── Paperless ────────────────────────────────────────────────────────────────────────────

    search_paperless_documents: defineCatalogAction({
        group: 'paperless',
        name: 'search_paperless_documents',
        description:
            'Search Paperless documents. Use documentType to filter by invoice category, or "any" (the default) for all types, including misclassified ones. Returns { total_count, page, page_size, documents } with the custom fields parsed under their friendly names. Read-only.',
        schemaVersion: 1,
        input: z.object({
            query: z.string().optional().describe('Full-text search query.'),
            documentType: z
                .enum(['incoming_invoice', 'outgoing_invoice', 'any'])
                .optional()
                .describe('Filter by document type category; "any" (default) = no type filter.'),
            documentTypeId: z
                .number()
                .int()
                .optional()
                .describe('Exact document type id; takes precedence over documentType.'),
            correspondentId: z.number().int().optional().describe('Filter by correspondent id.'),
            tagIds: z
                .array(z.number().int())
                .optional()
                .describe('Only documents carrying ALL of these tag ids (ids from list_paperless_tags).'),
            ordering: z.string().optional().describe('Sort order, e.g. "-created", "id", "-added" (default).'),
            page: z.number().int().min(1).optional().describe('Page number (default 1).'),
            pageSize: z.number().int().min(1).optional().describe('Results per page (default 25, at most 100).'),
        }),
        effects: 'read',
        network: true,
        run: (input) => searchPaperlessDocuments(input),
    }),

    get_paperless_document: defineCatalogAction({
        group: 'paperless',
        name: 'get_paperless_document',
        description:
            'Get the full context of one Paperless document in one call: metadata, the OCR content (truncated) and the parsed custom fields. Read-only.',
        schemaVersion: 1,
        input: z.object({ documentId: z.number().int().describe('The Paperless document id.') }),
        effects: 'read',
        network: true,
        run: (input) => getPaperlessDocumentView(input.documentId),
    }),

    get_paperless_processing_status: defineCatalogAction({
        group: 'paperless',
        name: 'get_paperless_processing_status',
        description:
            'Overview of the processing state of the invoice documents: how many have an invoice number and how many are matched to a Qonto transaction. Read-only.',
        schemaVersion: 1,
        input: z.object({
            documentType: z
                .enum(['incoming_invoice', 'outgoing_invoice', 'all'])
                .optional()
                .describe('Which document type(s) to check (default all).'),
        }),
        effects: 'read',
        network: true,
        run: (input) => paperlessProcessingStatus(input.documentType ?? 'all'),
    }),

    /** What became of an upload: Paperless answers one with the id of a task. */
    get_paperless_task: defineCatalogAction({
        group: 'paperless',
        name: 'get_paperless_task',
        description:
            'Read one Paperless task by its UUID, e.g. the consumption of an uploaded file: whether it is waiting, done or failed, the reason, and the id of the document it made. Read-only.',
        schemaVersion: 1,
        input: z.object({ taskId: z.string().min(1).describe('The UUID of the task.') }),
        effects: 'read',
        network: true,
        run: (input) => paperlessTask(input.taskId),
    }),

    update_paperless_document: defineCatalogAction({
        group: 'paperless',
        name: 'update_paperless_document',
        description:
            'Update the metadata and custom fields of a Paperless document. Custom fields take friendly names (e.g. "invoice_number") instead of ids, and are merged into the existing ones. Returns the document summary. Writes the Paperless instance.',
        schemaVersion: 1,
        input: z.object({
            documentId: z.number().int().describe('The Paperless document id.'),
            title: z.string().optional().describe('New document title.'),
            correspondentId: z.number().int().nullable().optional().describe('Correspondent id (null to unset).'),
            documentTypeId: z.number().int().nullable().optional().describe('Document type id (null to unset).'),
            tagIds: z.array(z.number().int()).optional().describe('Replace ALL tags with these ids.'),
            created: isoDay.optional().describe('Document date (YYYY-MM-DD).'),
            customFields: z
                .record(z.string(), z.unknown())
                .optional()
                .describe(
                    'Custom field updates by friendly name, e.g. {"invoice_number": "INV-001", "total_gross": "EUR100.00"}.',
                ),
        }),
        effects: 'external',
        onCopy: 'live',
        idempotent: true,
        run: (input) => {
            const { documentId: _documentId, ...changes } = input;
            if (!Object.values(changes).some((value) => value !== undefined)) {
                throw new Error(_('There is nothing to change: give at least one field.'));
            }
            return updatePaperlessDocumentView(input);
        },
    }),

    upload_paperless_document: defineCatalogAction({
        group: 'paperless',
        name: 'upload_paperless_document',
        description:
            'Upload a LOCAL file (PDF, image, scan) into Paperless with metadata and custom fields. Waits for the consumption, then sets the custom fields (friendly names, e.g. {"data_scope":"privat"}). Returns the created document id, or the existing one when Paperless detects a duplicate. Writes the Paperless instance.',
        schemaVersion: 1,
        input: z.object({
            filePath: z
                .string()
                .min(1)
                .describe('Path of the local file to upload (server-local, e.g. an absolute path).'),
            title: z.string().optional().describe('Document title.'),
            correspondentId: z
                .number()
                .int()
                .optional()
                .describe('Correspondent id (see list_paperless_correspondents).'),
            correspondentName: z
                .string()
                .optional()
                .describe('Correspondent by name — reused if it exists (case-insensitive), else created.'),
            documentTypeId: z
                .number()
                .int()
                .optional()
                .describe('Document type id (see list_paperless_document_types).'),
            tagIds: z.array(z.number().int()).optional().describe('Tag ids to attach (see list_paperless_tags).'),
            tagNames: z
                .array(z.string())
                .optional()
                .describe('Tag names to attach — each reused if it exists, else created.'),
            created: isoDay.optional().describe('Document date (YYYY-MM-DD).'),
            customFields: z
                .record(z.string(), z.unknown())
                .optional()
                .describe('Custom fields by friendly name, e.g. {"data_scope":"privat","ai_note":"…"}.'),
        }),
        effects: 'external',
        run: (input) => uploadPaperlessDocumentView(input),
    }),

    create_paperless_correspondent: defineCatalogAction({
        group: 'paperless',
        name: 'create_paperless_correspondent',
        description:
            'Create a correspondent (sender/customer), or return the existing one when a correspondent of that name already exists (case-insensitive). Use it when a document needs a correspondent that list_paperless_correspondents does not show yet, then assign it with update_paperless_document. Writes the Paperless instance.',
        schemaVersion: 1,
        input: z.object({
            name: z.string().describe('The correspondent — the sender or customer as printed on the document.'),
            match: z.string().optional().describe('Optional auto-match text for future documents.'),
            matchingAlgorithm: z
                .number()
                .int()
                .optional()
                .describe('Paperless matching algorithm (0=none, 1=any, 2=all, 3=literal, 4=regex, 6=auto).'),
            isInsensitive: z.boolean().optional().describe('Case-insensitive matching (Paperless default: true).'),
        }),
        effects: 'external',
        onCopy: 'live',
        run: (input) => createPaperlessCorrespondent(input),
    }),

    // ── Qonto ────────────────────────────────────────────────────────────────────────────────

    search_qonto_transactions: defineCatalogAction({
        group: 'qonto',
        name: 'search_qonto_transactions',
        description:
            'Search the Qonto bank transactions of one account by date range, side (credit/debit) and attachment status. Amounts are in whole currency units. Read-only.',
        schemaVersion: 1,
        input: z.object({
            settledAtFrom: isoDay.optional().describe('Start date (YYYY-MM-DD).'),
            settledAtTo: isoDay.optional().describe('End date (YYYY-MM-DD).'),
            side: z.enum(['credit', 'debit']).optional().describe('Only credits or only debits.'),
            withAttachments: z
                .boolean()
                .optional()
                .describe('Only transactions with (true) or without (false) attachments.'),
            bankAccountId: z.string().optional().describe('Bank account id (the default account when omitted).'),
            iban: z.string().optional().describe('The account by its IBAN instead of its id.'),
        }),
        effects: 'read',
        network: true,
        run: (input) => qontoSearchTransactions(input),
    }),

    get_qonto_transaction: defineCatalogAction({
        group: 'qonto',
        name: 'get_qonto_transaction',
        description: 'Get one Qonto transaction with its full details and the metadata of its attachments. Read-only.',
        schemaVersion: 1,
        input: z.object({ transactionId: z.string().min(1).describe('The Qonto transaction id.') }),
        effects: 'read',
        network: true,
        run: (input) => qontoTransactionDetail(input.transactionId),
    }),

    create_outgoing_invoice_draft: defineCatalogAction({
        group: 'qonto',
        name: 'create_outgoing_invoice_draft',
        description:
            "Create a DRAFT outgoing (customer) invoice through the entity's configured invoicing back-end (Qonto today). Never sends — a person reviews and sends it. The Qonto back-end finds or creates the customer by name. Use dryRun to preview the resolved payload and any validation problems without creating anything. Writes the invoicing back-end.",
        schemaVersion: 2,
        input: z.object({
            entityId: z
                .string()
                .optional()
                .describe('The entity whose invoicing back-end applies (default: the workspace Qonto config).'),
            client: qontoClientSchema.describe('The customer to bill — matched or created by name (Qonto back-end).'),
            invoice: qontoInvoiceSpecSchema.describe('The invoice content.'),
            dryRun: z
                .boolean()
                .optional()
                .describe('Preview the resolved payload and the validation problems without creating anything.'),
        }),
        effects: 'external',
        onCopy: 'live',
        run: async (input) => {
            const client = { ...input.client, kind: input.client.kind ?? 'company' } as CreateClientBody;
            const result = await createOutgoingInvoiceDraft({
                entityId: input.entityId,
                client,
                invoice: input.invoice as InvoiceSpec,
                dryRun: input.dryRun ?? false,
            });
            return {
                dryRun: result.dryRun,
                provider: result.provider,
                providerType: result.providerType,
                client: result.client ?? null,
                problems: result.problems,
                draft: result.draft
                    ? {
                          id: result.draft.id,
                          number: result.draft.number,
                          status: result.draft.status,
                          url: result.draft.url,
                      }
                    : null,
                preview: result.dryRun ? result.input : undefined,
            };
        },
    }),

    finalize_qonto_invoice: defineCatalogAction({
        group: 'qonto',
        name: 'finalize_qonto_invoice',
        description:
            "Finalize a DRAFT Qonto client invoice (draft -> unpaid): Qonto assigns the final number and freezes the invoice. IRREVERSIBLE: a finalized invoice is legally issued, so the call waits for the person's approval before it runs. Previews by default; pass confirm=true to finalize. Afterwards the recurring schedule that recorded the invoice is reconciled, so the PROFORMA number is replaced. Does not send anything. Writes the Qonto instance.",
        schemaVersion: 1,
        input: z.object({
            invoiceId: z.string().min(1).describe('The id of the draft client invoice.'),
            confirm: z.boolean().optional().describe('true = really finalize; omitted or false = preview only.'),
            entityId: z
                .string()
                .optional()
                .describe('The entity of the draft: bills the time entries the draft reserved.'),
        }),
        effects: 'external',
        onCopy: 'live',
        destructive: true,
        approval: true,
        approvalReason:
            'Finalizing gives the invoice its number and issues it legally; it cannot be undone — the person decides.',
        run: (input) =>
            qontoFinalizeInvoice(input.invoiceId, { confirm: input.confirm === true, entityId: input.entityId }),
    }),

    cancel_qonto_invoice: defineCatalogAction({
        group: 'qonto',
        name: 'cancel_qonto_invoice',
        description:
            "Cancel an OPEN Qonto client invoice with a credit note (Stornorechnung) over its whole amount; Qonto then sets the invoice to canceled. IRREVERSIBLE, so the call waits for the person's approval before it runs. Previews the credit note by default; pass confirm=true to book it. Returns the number of the credit note. Refuses drafts, paid invoices and invoices the app cannot mirror exactly. Does not send anything. Writes the Qonto instance.",
        schemaVersion: 1,
        input: z.object({
            entityId: z.string().min(1).describe('The entity that bills through Qonto.'),
            invoiceId: z.string().min(1).describe('The id of the open client invoice.'),
            reason: z
                .string()
                .optional()
                .describe('Why the invoice is cancelled, printed on the credit note (at most 500 characters).'),
            confirm: z.boolean().optional().describe('true = really cancel; omitted or false = preview only.'),
        }),
        effects: 'external',
        onCopy: 'live',
        destructive: true,
        approval: true,
        approvalReason:
            'It books a Stornorechnung in the business’s name and the cancellation cannot be taken back, so the person decides.',
        run: (input) =>
            qontoCancelInvoice(input.invoiceId, {
                entityId: input.entityId,
                reason: input.reason,
                confirm: input.confirm === true,
            }),
    }),

    // ── Across the two systems ───────────────────────────────────────────────────────────────

    match_transaction_to_document: defineCatalogAction({
        group: 'crossSystem',
        name: 'match_transaction_to_document',
        description:
            'Link a Qonto bank transaction to a Paperless document: the Qonto facts (transaction id, amount, currency, settled date, label, reference) become custom fields of the document. Writes the Paperless instance.',
        schemaVersion: 1,
        input: z.object({
            qontoTransactionId: z.string().min(1).describe('The Qonto transaction id.'),
            paperlessDocumentId: z.number().int().describe('The Paperless document id.'),
        }),
        effects: 'external',
        onCopy: 'live',
        idempotent: true,
        run: (input) => matchTransactionToDocument(input.qontoTransactionId, input.paperlessDocumentId),
    }),

    push_document_to_qonto: defineCatalogAction({
        group: 'crossSystem',
        name: 'push_document_to_qonto',
        description:
            'Download a Paperless document and upload it as the receipt of its Qonto transaction, then record qonto_attachment_id in Paperless. A document that already has an attachment is skipped. Use dryRun to only check what would happen. On the command line, all takes every document that has a transaction and no attachment yet. Writes Qonto and the Paperless instance.',
        schemaVersion: 1,
        input: z.object({
            paperlessDocumentId: z
                .number()
                .int()
                .optional()
                .describe('The Paperless document id. Required unless all is set.'),
            qontoTransactionId: z
                .string()
                .optional()
                .describe('The Qonto transaction id; omitted = the qonto_transaction_id custom field of the document.'),
            dryRun: z.boolean().optional().describe('Only check what would happen (default false).'),
            all: z
                .boolean()
                .optional()
                .describe('Take every document that has a Qonto transaction and no attachment there yet.'),
            settledFrom: z
                .string()
                .optional()
                .describe('With all: only transactions settled on or after this day (YYYY-MM-DD).'),
            settledTo: z
                .string()
                .optional()
                .describe('With all: only transactions settled on or before this day (YYYY-MM-DD).'),
            limit: z.number().int().positive().optional().describe('With all: at most this many documents.'),
        }),
        // A bulk upload to the bank is the person's: an agent names the one document it means.
        agentOmittedFields: ['all', 'settledFrom', 'settledTo', 'limit'],
        effects: 'external',
        onCopy: 'live',
        run: ({ paperlessDocumentId, qontoTransactionId, all, dryRun, settledFrom, settledTo, limit }) => {
            const bulk = settledFrom ?? settledTo ?? limit;
            if (all) {
                if (paperlessDocumentId !== undefined || qontoTransactionId !== undefined) {
                    throw new Error('Give either one document, or all.');
                }
                return pushDocumentsToQonto({ dryRun, settledFrom, settledTo, limit });
            }
            if (paperlessDocumentId === undefined) throw new Error('Name the document: paperlessDocumentId.');
            if (bulk !== undefined) throw new Error('settledFrom, settledTo and limit go with all.');
            return pushDocumentToQonto(paperlessDocumentId, { qontoTransactionId, dryRun });
        },
    }),

    get_reconciliation_status: defineCatalogAction({
        group: 'crossSystem',
        name: 'get_reconciliation_status',
        description:
            'Cross-system reconciliation overview of one month: how many Qonto transactions are matched to a Paperless document, need no receipt or lack one, and how many invoice documents have a Qonto match. Read-only.',
        schemaVersion: 1,
        input: z.object({
            month: z
                .string()
                .regex(/^\d{4}-\d{2}$/)
                .describe('The month, YYYY-MM.'),
            bankAccountId: z
                .string()
                .optional()
                .describe('The Qonto bank account id (the default account when omitted).'),
        }),
        effects: 'read',
        network: true,
        run: (input) => reconciliationStatus(input.month, input.bankAccountId),
    }),
};
