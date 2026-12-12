/**
 * Read-only Qonto API actions for CLI commands.
 * Each function calls the client and returns the result (command layer handles output).
 */

import {
    getOrganization,
    listBankAccounts,
    getBankAccount,
    listTransactions,
    getTransaction,
    listStatements,
    getStatement,
    listClients,
    findClientByName,
    listClientInvoices,
    updateClientInvoice,
    sendClientInvoice,
    finalizeClientInvoice,
    getClientInvoice,
    assertFinalizable,
    buildClientInvoiceBody,
    buildSendInvoiceBody,
    getDefaultBankAccountId,
    listTransactionAttachments,
} from '../clients/qonto/index.ts';
import { reconcileAfterFinalize } from './recurring-invoices.ts';
import { checkTimeBeforeFinalize, settleTimeOnFinalize } from './time-invoice.ts';
import { _ } from '../lib/i18n.ts';
import type {
    ListTransactionsParams,
    ListStatementsParams,
    ListClientInvoicesParams,
    CreateClientBody,
    InvoiceSpec,
    SendInvoiceSpec,
} from '../clients/qonto/index.ts';

export async function qontoOrg(includeExternalAccounts = false) {
    return getOrganization({ includeExternalAccounts });
}

export async function qontoBankAccounts() {
    return listBankAccounts();
}

export async function qontoBankAccount(accountId: string) {
    return getBankAccount(accountId);
}

export async function qontoTransactions(params: ListTransactionsParams) {
    return listTransactions(params);
}

export async function qontoTransaction(transactionId: string) {
    return getTransaction(transactionId);
}

export interface SearchQontoTransactionsInput {
    settledAtFrom?: string;
    settledAtTo?: string;
    side?: 'credit' | 'debit';
    withAttachments?: boolean;
    /** Default: the configured default bank account. */
    bankAccountId?: string;
}

/** The transactions of a bank account in the compact shape an agent reads (amounts in whole currency units). */
export async function qontoSearchTransactions(input: SearchQontoTransactionsInput) {
    const bankAccountId = input.bankAccountId || getDefaultBankAccountId() || undefined;
    if (!bankAccountId) throw new Error(_('No bankAccountId given and QONTO_DEFAULT_BANK_ACCOUNT_ID is not set.'));
    const transactions = await listTransactions({
        bankAccountId,
        settled_at_from: input.settledAtFrom,
        settled_at_to: input.settledAtTo,
        side: input.side,
        with_attachments: input.withAttachments,
    });
    return {
        count: transactions.length,
        transactions: transactions.map((t) => ({
            id: t.id,
            amount: t.amount_cents / 100,
            currency: t.currency,
            side: t.side,
            label: t.label,
            reference: t.reference,
            settled_at: t.settled_at,
            emitted_at: t.emitted_at,
            status: t.status,
            category: t.category,
            vat_rate: t.vat_rate,
            has_attachments: (t.attachment_ids?.length ?? 0) > 0,
            attachment_count: t.attachment_ids?.length ?? 0,
        })),
    };
}

/** One transaction in full, with its attachment metadata (a failing attachment listing leaves it empty). */
export async function qontoTransactionDetail(transactionId: string) {
    const t = await getTransaction(transactionId);
    let attachments: unknown[] = [];
    if (t.attachment_ids?.length) {
        try {
            attachments = await listTransactionAttachments(transactionId);
        } catch {
            // The attachment listing may fail — the transaction is still worth answering.
        }
    }
    return {
        id: t.id,
        amount: t.amount_cents / 100,
        currency: t.currency,
        side: t.side,
        operation_type: t.operation_type,
        label: t.label,
        note: t.note,
        reference: t.reference,
        settled_at: t.settled_at,
        emitted_at: t.emitted_at,
        updated_at: t.updated_at,
        status: t.status,
        category: t.category,
        vat_amount: t.vat_amount,
        vat_rate: t.vat_rate,
        attachment_ids: t.attachment_ids ?? [],
        attachments,
    };
}

export async function qontoStatements(params: ListStatementsParams = {}) {
    return listStatements(params);
}

export async function qontoStatement(statementId: string) {
    return getStatement(statementId);
}

export async function qontoClients() {
    return listClients();
}

export async function qontoClientInvoices(params: ListClientInvoicesParams = {}) {
    return listClientInvoices(params);
}

export interface CreateInvoiceInput {
    /** Client data for find-or-create (matched by name). */
    client: CreateClientBody;
    /** Invoice spec (without client_id; resolved here). */
    invoice: InvoiceSpec;
    /** If true, resolve the client read-only and print the payload without creating anything. */
    dryRun?: boolean;
}

/**
 * Update an existing DRAFT invoice in place from the same { client, invoice } spec.
 * Resolves the client by name (reuse), rebuilds the body, then PATCHes the draft.
 */
export async function qontoUpdateInvoice(invoiceId: string, input: CreateInvoiceInput) {
    const { client: clientBody, invoice, dryRun } = input;
    const name = clientBody.name ?? [clientBody.first_name, clientBody.last_name].filter(Boolean).join(' ');
    const existing = name ? await findClientByName(name) : undefined;
    const clientId = existing?.id ?? '<<resolved-on-update>>';
    const body = buildClientInvoiceBody(clientId, invoice);

    if (dryRun) {
        return { dryRun: true, invoiceId, client: { id: clientId, name }, invoice: body };
    }
    const result = await updateClientInvoice(invoiceId, body);
    return { dryRun: false, invoiceId, client: { id: clientId, name }, invoice: result };
}

/**
 * Send a finalized invoice by email. Outward-facing: only sends when opts.confirm is true,
 * otherwise returns a preview of the exact payload so a human can approve it first.
 */
export async function qontoSendInvoice(invoiceId: string, spec: SendInvoiceSpec, opts: { confirm?: boolean } = {}) {
    const body = buildSendInvoiceBody(spec);
    if (!opts.confirm) {
        return {
            sent: false,
            note: 'Preview only — re-run with --confirm to actually send this email.',
            invoiceId,
            body,
        };
    }
    const result = await sendClientInvoice(invoiceId, body);
    return { sent: true, invoiceId, body, result };
}

/**
 * Finalize a DRAFT invoice (draft -> unpaid, final number). Irreversible, so it only runs when
 * opts.confirm is true; otherwise it returns a preview of the invoice that would be frozen. After
 * finalizing, the recurring schedule that recorded the invoice is reconciled so its PROFORMA number
 * is replaced right away. With `entityId`, the time entries the draft reserved are checked first and
 * billed afterwards, exactly like the desktop path; without it there is no entity to look them up under.
 */
export async function qontoFinalizeInvoice(
    invoiceId: string,
    opts: { confirm?: boolean; path?: string; entityId?: string } = {},
) {
    const current = await getClientInvoice(invoiceId);
    assertFinalizable(current);
    if (!opts.confirm) {
        return {
            finalized: false,
            note: 'Preview only — re-run with --confirm to finalize. This assigns the final number and cannot be undone.',
            invoiceId,
            number: current.number ?? null,
            status: current.status,
        };
    }
    if (opts.entityId) checkTimeBeforeFinalize(opts.entityId, invoiceId);
    const invoice = await finalizeClientInvoice(invoiceId);
    if (opts.entityId) settleTimeOnFinalize(opts.entityId, invoiceId);
    const { result, error } = await reconcileAfterFinalize(invoiceId, opts.path);
    return {
        finalized: true,
        invoiceId,
        number: invoice.number ?? null,
        status: invoice.status,
        reconcile: result ? { changes: result.changes, rewritten: result.rewritten } : null,
        reconcileError: error,
    };
}
