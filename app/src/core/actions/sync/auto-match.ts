/**
 * The automatic run of `match_qonto_paperless`: import every unmatched attachment and
 * update every matched one that has an update pending.
 *
 * ## Why this lives in core and not in the CLI
 *
 * The CLI's `--auto` mode is a WRITE (it uploads documents and rewrites custom fields), and a
 * write an agent may perform must live in core — otherwise the agent would need the CLI
 * frontend, and the command layer forbids core actions from reaching into a frontend.
 *
 * The CLI used to own this logic and PRINTED its progress with `console.log`. A core action
 * cannot print: the agent gets the result, the CLI renders it. So the core version reports
 * through the returned result — one entry per touched attachment — and the CLI prints it.
 *
 * ## Why the amount check is kept
 *
 * When several Qonto transactions share one attachment (duplicate receipts, Sammelrechnungen),
 * the same Paperless document can match more than one transaction. Linking the wrong one
 * overwrites a correct link, so the amount must match before any metadata is written.
 */

import { getDocument, getCustomFieldValue, parseMonetaryValue } from '@steuererklaerung/paperless';

import { DEFAULTS } from '../../constants.ts';
import { getLogger } from '../../lib/logger.ts';
import { loadPaperlessConfig } from '../../config/index.ts';
import type { SyncConfig } from '../../config/index.ts';
import { importAttachmentToPaperless, updateExistingDocumentQontoMetadata } from './import.ts';
import type { TransactionMatchItem } from './match-qonto-paperless.ts';
import type { MatchQontoPaperlessReport } from './match-qonto-paperless.ts';

const log = getLogger('sync-import');

const AMOUNT_MISMATCH_TOLERANCE = DEFAULTS.AMOUNT_TOLERANCE_EUR;

/**
 * When a Qonto transaction has multiple attachments (e.g. duplicate receipts with different
 * filenames), the same Paperless document can be matched by filename to more than one transaction.
 * We only apply Qonto metadata if the transaction amount matches the document's invoice amount,
 * so we don't overwrite the correct link with the wrong transaction.
 *
 * Returns { skip: true, reason } when document has an invoice amount and it doesn't match the
 * transaction amount (same currency). Otherwise returns { skip: false }.
 */
export async function shouldSkipLinkBecauseAmountMismatch(
    documentId: number,
    amountCents: number,
    amountCurrency: string,
    config: SyncConfig,
    /** For Sammelrechnungen: all transactions sharing this attachment (amounts in cents). */
    sharedTransactions?: Array<{ amount_cents: number; side: 'credit' | 'debit' }>,
): Promise<{ skip: boolean; reason?: string }> {
    const cf = config.custom_field_ids;
    if (cf.total_gross <= 0) return { skip: false };

    const doc = await getDocument(documentId);
    const grossParsed = parseMonetaryValue(getCustomFieldValue(doc, cf.total_gross));
    if (!grossParsed) return { skip: false };

    const docAmount = grossParsed.amount;
    const docCurrency = (grossParsed.currency || 'EUR').toUpperCase();
    const txCurrency = (amountCurrency || 'EUR').trim().toUpperCase();
    if (docCurrency !== txCurrency) return { skip: false };

    // Single-transaction check
    const txAmount = Math.abs(amountCents) / 100;
    if (Math.abs(txAmount - docAmount) <= AMOUNT_MISMATCH_TOLERANCE) return { skip: false };

    // Sammelrechnung: check if the SUM of all shared transactions matches the invoice total
    if (sharedTransactions && sharedTransactions.length > 1) {
        const sumAmount = sharedTransactions.reduce((s, t) => s + Math.abs(t.amount_cents) / 100, 0);
        if (Math.abs(sumAmount - docAmount) <= AMOUNT_MISMATCH_TOLERANCE) {
            return { skip: false }; // Sum matches → it's a valid Sammelrechnung
        }
    }

    return {
        skip: true,
        reason: `Document #${documentId} has invoice amount ${docAmount.toFixed(2)} ${docCurrency}, transaction is ${txAmount.toFixed(2)} ${txCurrency} – skip to avoid wrong link (e.g. duplicate attachments).`,
    };
}

/** Returns a message if import is not possible (missing config); null if ready. */
export function getImportBlockReason(config: SyncConfig): string | null {
    if (!config.custom_field_ids.qonto_transaction_id || !config.custom_field_ids.qonto_attachment_id) {
        return 'Bitte zuerst "steuer setup_paperless_fields" ausführen, um Custom-Field-IDs in sync-config.json zu setzen.';
    }
    if (!config.document_type_ids.incoming_invoice || !config.document_type_ids.outgoing_invoice) {
        return 'Bitte zuerst "steuer setup_paperless_fields" ausführen, um Document-Type-IDs in sync-config.json zu setzen.';
    }
    return null;
}

/** Params to write Qonto metadata to a Paperless document (shared by update and link). */
function qontoMetadataParams(
    tx: TransactionMatchItem,
    att: TransactionMatchItem['attachments'][0],
    config: SyncConfig,
): Parameters<typeof updateExistingDocumentQontoMetadata>[1] {
    return {
        transactionId: tx.transaction_id,
        attachmentId: att.attachment_id,
        side: tx.side,
        amount_cents: tx.amount_cents,
        settled_at: tx.settled_at,
        amount_currency: tx.amount_currency,
        label: tx.label,
        reference: tx.reference,
        vat_amount: tx.vat_amount,
        config,
    };
}

/** What happened to ONE attachment of one transaction. */
export type AutoMatchOutcome = 'imported' | 'updated' | 'linked' | 'skipped' | 'error';

export interface AutoMatchEntry {
    /** The Qonto transaction the attachment belongs to. */
    transactionId: string;
    /** The Qonto attachment. */
    attachmentId: string;
    /** The file name of the attachment, if Qonto knows one. */
    fileName?: string | null;
    /** What the run did with it. */
    outcome: AutoMatchOutcome;
    /** The Paperless document it landed in (for imported/updated/linked/skipped). */
    documentId?: number;
    /** Why it was skipped, or what went wrong. */
    message?: string;
}

export interface AutoMatchResult {
    imported: number;
    updated: number;
    skipped: number;
    errors: number;
    /** One entry per touched attachment — what the CLI renders and what an agent reads. */
    entries: AutoMatchEntry[];
}

export interface AutoMatchOptions {
    /** The sync config; loaded from disk when omitted. */
    config?: SyncConfig;
    /**
     * Report only: say what WOULD happen, write nothing.
     *
     * The dry run still asks Paperless for the document amounts (that is a read), but it
     * uploads nothing and changes no metadata.
     */
    dryRun?: boolean;
}

/**
 * Run the match in automatic mode: import all unmatched attachments and update all matched
 * with needsUpdate. No prompts; suitable for scripts, agents and non-TTY.
 *
 * Throws when the sync config lacks the IDs the import needs — the run would import nothing
 * but claim success otherwise.
 */
export async function runAutoMatch(
    report: MatchQontoPaperlessReport,
    options: AutoMatchOptions = {},
): Promise<AutoMatchResult> {
    const result: AutoMatchResult = { imported: 0, updated: 0, skipped: 0, errors: 0, entries: [] };
    const config = options.config ?? loadPaperlessConfig({ strict: false });
    const blockReason = getImportBlockReason(config);
    if (blockReason) {
        throw new Error(blockReason);
    }

    for (const tx of report.transactions) {
        for (const att of tx.attachments) {
            const hasUpdate = att.matched && att.candidates.some((c) => c.needsUpdate);
            const hasLink = att.matched && att.candidates.some((c) => c.needsLink);
            const docId = att.matched
                ? (att.candidates.find((c) => c.needsUpdate) ?? att.candidates[0])?.id
                : undefined;
            const label = att.file_name ?? att.attachment_id;

            if (att.matched && (hasUpdate || hasLink) && docId != null) {
                const { skip, reason } = await shouldSkipLinkBecauseAmountMismatch(
                    docId,
                    tx.amount_cents,
                    tx.amount_currency || 'EUR',
                    config,
                    tx.shared_attachment_transactions,
                );
                if (skip) {
                    result.skipped += 1;
                    const msg = reason ?? 'amount mismatch';
                    log.info(msg);
                    result.entries.push({
                        transactionId: tx.transaction_id,
                        attachmentId: att.attachment_id,
                        fileName: att.file_name,
                        outcome: 'skipped',
                        documentId: docId,
                        message: msg,
                    });
                    continue;
                }
                const verb = hasUpdate ? 'Updated' : 'Linked';
                if (options.dryRun) {
                    result.updated += 1;
                    result.entries.push({
                        transactionId: tx.transaction_id,
                        attachmentId: att.attachment_id,
                        fileName: att.file_name,
                        outcome: hasUpdate ? 'updated' : 'linked',
                        documentId: docId,
                        message: 'dry run: nothing written',
                    });
                    continue;
                }
                try {
                    await updateExistingDocumentQontoMetadata(docId, qontoMetadataParams(tx, att, config));
                    result.updated += 1;
                    result.entries.push({
                        transactionId: tx.transaction_id,
                        attachmentId: att.attachment_id,
                        fileName: att.file_name,
                        outcome: hasUpdate ? 'updated' : 'linked',
                        documentId: docId,
                        message: `${verb} document #${docId}`,
                    });
                } catch (err) {
                    result.errors += 1;
                    const msg = err instanceof Error ? err.message : String(err);
                    log.error(`${verb} failed for document #${docId}: ${msg}`, err);
                    result.entries.push({
                        transactionId: tx.transaction_id,
                        attachmentId: att.attachment_id,
                        fileName: att.file_name,
                        outcome: 'error',
                        documentId: docId,
                        message: `${verb} failed: ${msg}`,
                    });
                }
                continue;
            }

            if (att.matched) {
                result.skipped += 1;
                result.entries.push({
                    transactionId: tx.transaction_id,
                    attachmentId: att.attachment_id,
                    fileName: att.file_name,
                    outcome: 'skipped',
                    message: 'already in Paperless, nothing to update',
                });
                continue;
            }

            if (options.dryRun) {
                result.imported += 1;
                result.entries.push({
                    transactionId: tx.transaction_id,
                    attachmentId: att.attachment_id,
                    fileName: att.file_name,
                    outcome: 'imported',
                    message: 'dry run: nothing uploaded',
                });
                continue;
            }

            try {
                const importResult = await importAttachmentToPaperless({
                    transactionId: tx.transaction_id,
                    attachmentId: att.attachment_id,
                    side: tx.side,
                    amount_cents: tx.amount_cents,
                    settled_at: tx.settled_at,
                    amount_currency: tx.amount_currency,
                    label: tx.label,
                    reference: tx.reference,
                    vat_amount: tx.vat_amount,
                    config,
                });
                result.imported += 1;
                result.entries.push({
                    transactionId: tx.transaction_id,
                    attachmentId: att.attachment_id,
                    fileName: att.file_name,
                    outcome: 'imported',
                    documentId: importResult.documentId,
                    message: importResult.created
                        ? `Imported (new document #${importResult.documentId}): ${label}`
                        : `Imported (duplicate → #${importResult.documentId}): ${label}`,
                });
            } catch (err) {
                result.errors += 1;
                const msg = err instanceof Error ? err.message : String(err);
                log.error(`Import failed for ${label}: ${msg}`, err);
                result.entries.push({
                    transactionId: tx.transaction_id,
                    attachmentId: att.attachment_id,
                    fileName: att.file_name,
                    outcome: 'error',
                    message: `Import failed: ${label}: ${msg}`,
                });
            }
        }
    }

    return result;
}
