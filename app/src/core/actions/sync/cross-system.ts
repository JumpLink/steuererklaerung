/**
 * Paperless ⇄ Qonto for one document or one month (issue #304, step 2c, PR 3).
 *
 * The logic of the hand-written `match_transaction_to_document`, `push_document_to_qonto` and
 * `get_reconciliation_status` MCP tools. The bulk versions are `matchQontoPaperless` and
 * `syncPaperlessToQonto`; these three work on exactly the pair or the month the caller names.
 */

import {
    downloadDocument,
    fetchPagesUntil,
    getCustomFieldValue,
    getDocument,
    hasSyncField,
    listDocuments,
    mergeCustomFields,
    updateDocument,
    type Document,
} from '@steuererklaerung/paperless';
import {
    getDefaultBankAccountId,
    getTransaction as getQontoTransaction,
    listTransactions as listQontoTransactions,
    uploadAttachmentToTransaction,
} from '../../clients/qonto/index.ts';
import { loadPaperlessConfig } from '../../config/index.ts';
import { parseDocumentCustomFields } from '../../lib/parsed-custom-fields.ts';
import { _, fmt } from '../../lib/i18n.ts';

/** Copy the Qonto facts of a transaction onto a Paperless document as custom fields. */
export async function matchTransactionToDocument(qontoTransactionId: string, paperlessDocumentId: number) {
    const config = loadPaperlessConfig();
    const cf = config.custom_field_ids;
    const [transaction, doc] = await Promise.all([
        getQontoTransaction(qontoTransactionId),
        getDocument(paperlessDocumentId),
    ]);

    const updates: Record<number, unknown> = {};
    if (cf.qonto_transaction_id > 0) updates[cf.qonto_transaction_id] = transaction.id;
    if (cf.qonto_transaction_amount > 0) {
        // The field is a float — a number, not a monetary string.
        updates[cf.qonto_transaction_amount] = transaction.amount_cents / 100;
    }
    if (cf.qonto_currency > 0) updates[cf.qonto_currency] = transaction.currency;
    if (cf.qonto_settled_at > 0 && transaction.settled_at) {
        updates[cf.qonto_settled_at] = transaction.settled_at.slice(0, 10);
    }
    if (cf.qonto_label > 0 && transaction.label) updates[cf.qonto_label] = transaction.label;
    if (cf.qonto_reference > 0 && transaction.reference) updates[cf.qonto_reference] = transaction.reference;
    if (cf.qonto_vat_amount > 0 && transaction.vat_amount != null) {
        updates[cf.qonto_vat_amount] = `${transaction.currency}${transaction.vat_amount.toFixed(2)}`;
    }
    if (cf.qonto_category > 0 && transaction.category) updates[cf.qonto_category] = transaction.category;

    const updateEntries = Object.entries(updates).map(([k, v]) => ({ field: Number(k), value: v }));
    const merged = mergeCustomFields(doc.custom_fields ?? [], updateEntries);
    const updated = await updateDocument(paperlessDocumentId, { custom_fields: merged });

    return {
        message: `Matched Qonto transaction ${transaction.id} to Paperless document ${doc.id}`,
        transaction: {
            id: transaction.id,
            amount: transaction.amount_cents / 100,
            currency: transaction.currency,
            label: transaction.label,
        },
        document: {
            id: updated.id,
            title: updated.title,
            custom_fields: parseDocumentCustomFields(updated, config),
        },
    };
}

/** Upload a Paperless document as the receipt of its linked Qonto transaction. */
export async function pushDocumentToQonto(
    paperlessDocumentId: number,
    opts: { qontoTransactionId?: string; dryRun?: boolean } = {},
) {
    const cf = loadPaperlessConfig().custom_field_ids;
    const doc = await getDocument(paperlessDocumentId);

    if (hasSyncField(doc, cf.qonto_attachment_id)) {
        const existingId = getCustomFieldValue(doc, cf.qonto_attachment_id);
        return { message: `Document ${doc.id} already has Qonto attachment (${existingId})`, skipped: true };
    }

    const txId = opts.qontoTransactionId || (getCustomFieldValue(doc, cf.qonto_transaction_id) as string | undefined);
    if (!txId) {
        throw new Error(
            fmt(
                _(
                    'Document {id} has no qonto_transaction_id. Provide qontoTransactionId manually or match the transaction first.',
                ),
                { id: doc.id },
            ),
        );
    }

    if (opts.dryRun) {
        return { message: `Would upload document ${doc.id} to Qonto transaction ${txId}`, dry_run: true };
    }

    const fileBuffer = await downloadDocument(paperlessDocumentId);
    const filename = doc.original_file_name ?? `document-${doc.id}.pdf`;
    const mimeType = doc.mime_type ?? 'application/pdf';

    // Qonto may answer an empty body on success, so the attachment id is optional.
    const result = await uploadAttachmentToTransaction(txId, fileBuffer, filename, mimeType);
    const attachmentId =
        result && typeof result === 'object' && 'id' in result ? (result as Record<string, unknown>).id : null;

    if (cf.qonto_attachment_id > 0) {
        const refId = attachmentId ?? txId;
        const merged = mergeCustomFields(doc.custom_fields ?? [], [{ field: cf.qonto_attachment_id, value: refId }]);
        await updateDocument(paperlessDocumentId, { custom_fields: merged });
    }

    return {
        message: `Uploaded document ${doc.id} to Qonto transaction ${txId}`,
        qonto_attachment_id: attachmentId ?? txId,
        qonto_transaction_id: txId,
    };
}

/** Which Qonto transactions of a month have a Paperless receipt, and which receipts have a transaction. */
export async function reconciliationStatus(month: string, bankAccountIdInput?: string) {
    const config = loadPaperlessConfig();
    const cf = config.custom_field_ids;

    const [year, mon] = month.split('-').map(Number);
    const dateFrom = `${year}-${String(mon).padStart(2, '0')}-01`;
    const lastDay = new Date(year, mon, 0).getDate();
    const dateTo = `${year}-${String(mon).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

    const bankAccountId = bankAccountIdInput || getDefaultBankAccountId() || undefined;
    const qontoTxs = bankAccountId
        ? await listQontoTransactions({
              bankAccountId,
              settled_at_from: dateFrom,
              settled_at_to: `${dateTo}T23:59:59Z`,
          })
        : [];

    // The documents of the invoice types, filtered by date in memory; fetchPagesUntil stops
    // before it loads the whole history.
    const typeIds = [config.document_type_ids.incoming_invoice, config.document_type_ids.outgoing_invoice].filter(
        (id) => id > 0,
    );
    const isInMonth = (doc: Document): boolean => {
        const settledAt = getCustomFieldValue(doc, cf.qonto_settled_at) as string | undefined;
        const date = settledAt?.slice(0, 10) ?? doc.created?.slice(0, 10);
        if (!date) return false;
        return date >= dateFrom && date <= dateTo;
    };
    const paperlessDocs: Document[] = [];
    for (const typeId of typeIds) {
        const docs = await fetchPagesUntil(
            (page, pageSize) =>
                listDocuments({ document_type_id: typeId, page, page_size: pageSize, ordering: '-created' }),
            isInMonth,
            500,
        );
        paperlessDocs.push(...docs);
    }

    const paperlessWithQonto = paperlessDocs.filter((d) => hasSyncField(d, cf.qonto_transaction_id));
    const qontoTxIds = new Set(qontoTxs.map((t) => t.id));
    const paperlessQontoIds = new Set(
        paperlessWithQonto
            .map((d) => {
                // Comma-separated ids: a Sammelrechnung covers several transactions.
                const raw = getCustomFieldValue(d, cf.qonto_transaction_id) as string;
                return raw ? raw.split(',').map((s) => s.trim()) : [];
            })
            .flat()
            .filter(Boolean),
    );
    const qontoMatchedCount = [...qontoTxIds].filter((id) => paperlessQontoIds.has(id)).length;

    // Transactions that need no receipt: fees, transfers to the owner, top-ups.
    const noReceiptLabels = ['Qonto', 'OLINDA SAS'];
    const noReceiptCategories = ['fees'];
    const noReceiptReferences = ['Privatentnahme', 'Rueckueberweisung', 'Restguthaben', 'Uebertrag', 'Qonto Aufladung'];
    const qontoNoReceipt = qontoTxs.filter((t) => {
        if (paperlessQontoIds.has(t.id)) return false;
        if (t.category && noReceiptCategories.includes(t.category)) return true;
        if (t.label && noReceiptLabels.some((l) => t.label?.startsWith(l))) return true;
        if (t.reference && noReceiptReferences.some((r) => t.reference?.includes(r))) return true;
        return false;
    }).length;

    return {
        month,
        qonto: {
            total: qontoTxs.length,
            matched_to_paperless: qontoMatchedCount,
            no_receipt_needed: qontoNoReceipt,
            receipt_missing: qontoTxs.length - qontoMatchedCount - qontoNoReceipt,
        },
        paperless: {
            total: paperlessDocs.length,
            with_qonto_match: paperlessWithQonto.length,
            without_qonto_match: paperlessDocs.length - paperlessWithQonto.length,
        },
    };
}
