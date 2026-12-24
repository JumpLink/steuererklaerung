/**
 * Duplicate invoices in Paperless: the same sender, invoice number, gross amount and invoice date.
 *
 * Two steps, because the second one moves documents to the trash. `findDuplicateInvoices` reads and
 * describes each group in one line; `mergeDuplicateInvoices` takes the lines the person agreed to and
 * merges exactly those: a group that looks different by then is refused before anything is written.
 */

import {
    listDocuments,
    updateDocument,
    deleteDocument,
    type Document,
    getCustomFieldValue,
    isEmptyValue,
    normalizeAmountValue,
    fetchAllPages,
} from '@steuererklaerung/paperless';
import { getLogger } from '../../lib/logger.ts';
import { normalizeDateValue } from '@steuererklaerung/shared';
import type { SyncConfig } from '../../config/index.ts';
import { configMissingError } from '../../lib/errors.ts';
import { _, fmt } from '../../lib/i18n.ts';
import { recordFailure, type WithFailures } from './failures.ts';

const log = getLogger('paperless-find-duplicates');

/** The two kinds of invoice, by their key in the config. */
type InvoiceKind = 'incoming_invoice' | 'outgoing_invoice';

/** How much of a title or a number a group's line carries. */
const LABEL_LENGTH = 40;

export interface DuplicateInvoiceGroup {
    /** The group in one line: what it is, which document stays and which go. Names the group in a merge. */
    group: string;
    /** The document that stays: the one with the most filled custom fields. */
    primaryId: number;
    primaryTitle: string | null;
    /** The documents that go to the trash. */
    duplicateIds: number[];
    duplicateTitles: (string | null)[];
}

export interface MergeDuplicatesResult extends WithFailures {
    /** Groups whose fields were merged into the document that stays. */
    documentsMerged: number;
    /** Number of duplicates tagged and moved to trash. */
    duplicatesTrashed: number;
}

/** A group with its documents, the one that stays first. */
interface GroupOfDocuments {
    info: DuplicateInvoiceGroup;
    documents: Document[];
}

/** Number of custom fields that have a non-empty value. */
function countFilledCustomFields(doc: Document): number {
    if (!doc.custom_fields?.length) return 0;
    return doc.custom_fields.filter((c) => !isEmptyValue(c.value)).length;
}

/** Every field once: the value of the document with the most filled fields that has one. */
function mergeCustomFields(sorted: Document[]): Array<{ field: number; value: unknown }> {
    const byField = new Map<number, unknown>();
    for (const doc of sorted) {
        for (const { field, value } of doc.custom_fields ?? []) {
            if (!isEmptyValue(value) && !byField.has(field)) byField.set(field, value);
        }
    }
    return Array.from(byField.entries(), ([field, value]) => ({ field, value }));
}

const titleOf = (doc: Document): string | null => doc.original_file_name ?? doc.title ?? null;

/** Text from a document, quoted: a title must not be able to look like a part of the line. */
function quoted(text: string): string {
    return JSON.stringify(text.length > LABEL_LENGTH ? `${text.slice(0, LABEL_LENGTH - 1)}…` : text);
}

function describe(doc: Document): string {
    const title = titleOf(doc);
    return title ? `#${doc.id} ${quoted(title)}` : `#${doc.id}`;
}

function invoiceTypeId(config: SyncConfig, type: InvoiceKind): number {
    return config.document_type_ids[type] || configMissingError(`document_type_ids.${type}`);
}

async function duplicateGroups(config: SyncConfig, type: InvoiceKind): Promise<GroupOfDocuments[]> {
    const cf = config.custom_field_ids;
    const typeId = invoiceTypeId(config, type);
    const numberField = cf.invoice_number || configMissingError('custom_field_ids.invoice_number');
    const grossField = cf.total_gross || configMissingError('custom_field_ids.total_gross');
    const dateField = cf.invoice_date || configMissingError('custom_field_ids.invoice_date');
    const duplicateTagId = config.tag_ids.duplicate ?? 0;

    const documents = await fetchAllPages((page, pageSize) =>
        listDocuments({ document_type_id: typeId, page_size: pageSize, page }),
    );
    const byKey = new Map<string, { label: string; documents: Document[] }>();
    for (const doc of documents) {
        // The API filter is not always strict, and a document of an earlier run is done.
        if (doc.document_type !== typeId) continue;
        if (duplicateTagId > 0 && (doc.tags ?? []).includes(duplicateTagId)) continue;

        const number = String(getCustomFieldValue(doc, numberField) ?? '').trim();
        const date = normalizeDateValue(getCustomFieldValue(doc, dateField));
        const amount = normalizeAmountValue(getCustomFieldValue(doc, grossField));
        if (!number || date == null || amount == null) continue;

        // The sender is part of the key: another sender may use the same number.
        const key = JSON.stringify([doc.correspondent ?? null, number, date, amount]);
        const group = byKey.get(key) ?? { label: `${quoted(number)}, ${date}, ${amount}`, documents: [] };
        group.documents.push(doc);
        byKey.set(key, group);
    }

    return [...byKey.values()]
        .filter((group) => group.documents.length > 1)
        .map((group) => {
            const sorted = [...group.documents].sort(
                (a, b) => countFilledCustomFields(b) - countFilledCustomFields(a) || a.id - b.id,
            );
            const [primary, ...duplicates] = sorted;
            return {
                info: {
                    group: `${group.label}: keep ${describe(primary)}, trash ${duplicates.map(describe).join(', ')}`,
                    primaryId: primary.id,
                    primaryTitle: titleOf(primary),
                    duplicateIds: duplicates.map((d) => d.id),
                    duplicateTitles: duplicates.map(titleOf),
                },
                documents: sorted,
            };
        });
}

/** The groups of invoices that are in Paperless more than once. Writes nothing. */
export async function findDuplicateInvoices(config: SyncConfig, type: InvoiceKind): Promise<DuplicateInvoiceGroup[]> {
    return (await duplicateGroups(config, type)).map((group) => group.info);
}

/**
 * Tag a document as "duplicate" and move it to trash (soft-delete).
 * The tag makes it easy to identify why the document was trashed.
 */
async function tagAndTrashDuplicate(doc: Document, duplicateTagId: number): Promise<void> {
    // Add "duplicate" tag if not already present
    const existingTags = doc.tags ?? [];
    if (duplicateTagId > 0 && !existingTags.includes(duplicateTagId)) {
        await updateDocument(doc.id, { tags: [...existingTags, duplicateTagId] });
    }
    // Move to trash (Paperless uses SoftDeleteModel — DELETE = soft-delete)
    await deleteDocument(doc.id);
}

/**
 * Merge the named groups: the document that stays gets the custom fields of the others, and those
 * are tagged and moved to the trash. `groups` are the `group` lines of {@link findDuplicateInvoices}.
 */
export async function mergeDuplicateInvoices(
    config: SyncConfig,
    type: InvoiceKind,
    groups: readonly string[],
): Promise<MergeDuplicatesResult> {
    const found = new Map((await duplicateGroups(config, type)).map((group) => [group.info.group, group]));
    const chosen = [...new Set(groups)].map((line) => {
        const group = found.get(line);
        if (group) return group;
        throw new Error(
            fmt(
                _('There is no such group of duplicates (any more), so nothing was merged. Look again first: {group}'),
                { group: line },
            ),
        );
    });

    const duplicateTagId = config.tag_ids.duplicate ?? 0;
    const result: MergeDuplicatesResult = { documentsMerged: 0, duplicatesTrashed: 0, errors: 0, failures: [] };
    for (const { documents } of chosen) {
        const [primary, ...duplicates] = documents;
        try {
            await updateDocument(primary.id, { custom_fields: mergeCustomFields(documents) });
            result.documentsMerged += 1;
        } catch (e) {
            // Without the merge the others may hold the only copy of a value: they stay.
            log.error(`Failed to update document #${primary.id}: ${e instanceof Error ? e.message : e}`);
            recordFailure(result, primary.id, e);
            continue;
        }
        for (const doc of duplicates) {
            try {
                await tagAndTrashDuplicate(doc, duplicateTagId);
                result.duplicatesTrashed += 1;
            } catch (e) {
                log.error(`Failed to trash duplicate #${doc.id}: ${e instanceof Error ? e.message : e}`);
                recordFailure(result, doc.id, e);
            }
        }
    }
    return result;
}
