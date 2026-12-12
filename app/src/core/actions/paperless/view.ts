/**
 * The Paperless documents as an agent reads and writes them (issue #304, step 2c, PR 3).
 *
 * These were the logic of the hand-written `paperless_*` MCP tools. The catalog actions call them,
 * so the answer an agent gets keeps its shape: snake_case fields, the custom fields under their
 * friendly names, the OCR text cut at {@link MAX_CONTENT}.
 */

import {
    createCorrespondent,
    fetchAllPages,
    getDocument,
    hasSyncField,
    listCorrespondents,
    listDocuments,
    type Document,
    type UpdateDocumentPayload,
} from '@steuererklaerung/paperless';
import { loadPaperlessConfig, type SyncConfig } from '../../config/index.ts';
import { parseDocumentCustomFields } from '../../lib/parsed-custom-fields.ts';
import { _ } from '../../lib/i18n.ts';
import { paperlessUpdateDocumentFields } from './write.ts';
import { paperlessUploadDocument, type UploadDocumentInput } from './upload.ts';

/** The OCR text of a document is cut here, so one answer cannot fill the agent's context. */
const MAX_CONTENT = 50_000;

/** A compact document summary, for the lists. */
export function summarizeDocument(doc: Document, config: SyncConfig) {
    return {
        id: doc.id,
        title: doc.title,
        correspondent: doc.correspondent,
        document_type: doc.document_type,
        tags: doc.tags,
        created: doc.created,
        added: doc.added,
        original_file_name: doc.original_file_name,
        page_count: doc.page_count ?? null,
        custom_fields: parseDocumentCustomFields(doc, config),
    };
}

export interface SearchDocumentsInput {
    query?: string;
    /** The invoice category; `any` (the default) puts no type filter on the search. */
    documentType?: 'incoming_invoice' | 'outgoing_invoice' | 'any';
    /** An exact document type id; it wins over `documentType`. */
    documentTypeId?: number;
    correspondentId?: number;
    /** Only documents carrying ALL of these tags. */
    tagIds?: number[];
    ordering?: string;
    page?: number;
    pageSize?: number;
}

/** Search the documents. A page is at most 100 documents. */
export async function searchPaperlessDocuments(input: SearchDocumentsInput, config?: SyncConfig) {
    const cfg = config ?? loadPaperlessConfig();
    const documentType = input.documentType ?? 'any';
    const page = input.page ?? 1;
    const pageSize = input.pageSize ?? 25;

    let documentTypeId = input.documentTypeId;
    if (!documentTypeId && documentType !== 'any') {
        documentTypeId = cfg.document_type_ids[documentType];
        if (!documentTypeId || documentTypeId <= 0) documentTypeId = undefined;
    }

    const data = await listDocuments({
        query: input.query,
        document_type_id: documentTypeId,
        correspondent_id: input.correspondentId,
        tag_ids: input.tagIds,
        ordering: input.ordering ?? '-added',
        page,
        page_size: Math.min(pageSize, 100),
    });

    return {
        total_count: data.count,
        page,
        page_size: pageSize,
        documents: data.results.map((doc) => summarizeDocument(doc, cfg)),
    };
}

/** One document with its metadata, its OCR text (cut) and its custom fields under their friendly names. */
export async function getPaperlessDocumentView(id: number, config?: SyncConfig) {
    const cfg = config ?? loadPaperlessConfig();
    const doc = await getDocument(id);
    const content = doc.content
        ? doc.content.length > MAX_CONTENT
            ? doc.content.slice(0, MAX_CONTENT) + '\n... [truncated]'
            : doc.content
        : null;
    return {
        id: doc.id,
        title: doc.title,
        correspondent: doc.correspondent,
        document_type: doc.document_type,
        tags: doc.tags,
        created: doc.created,
        added: doc.added,
        modified: doc.modified,
        original_file_name: doc.original_file_name,
        page_count: doc.page_count ?? null,
        mime_type: doc.mime_type ?? null,
        content,
        custom_fields: parseDocumentCustomFields(doc, cfg),
    };
}

export interface UpdateDocumentViewInput {
    documentId: number;
    title?: string;
    /** `null` unsets the correspondent. */
    correspondentId?: number | null;
    /** `null` unsets the document type. */
    documentTypeId?: number | null;
    /** Replaces ALL tags. */
    tagIds?: number[];
    created?: string;
    customFields?: Record<string, unknown>;
}

/** Update a document's metadata and custom fields (by friendly name); the answer is its summary. */
export async function updatePaperlessDocumentView(input: UpdateDocumentViewInput, config?: SyncConfig) {
    const cfg = config ?? loadPaperlessConfig();
    const payload: UpdateDocumentPayload = {};
    if (input.title !== undefined) payload.title = input.title;
    if (input.correspondentId !== undefined) payload.correspondent = input.correspondentId;
    if (input.documentTypeId !== undefined) payload.document_type = input.documentTypeId;
    if (input.tagIds !== undefined) payload.tags = input.tagIds;
    if (input.created !== undefined) payload.created = input.created;
    const updated = await paperlessUpdateDocumentFields(input.documentId, {
        payload,
        customFields: input.customFields,
        config: cfg,
    });
    return summarizeDocument(updated, cfg);
}

/** Upload a local file, then answer with the created (or already existing) document. */
export async function uploadPaperlessDocumentView(input: UploadDocumentInput, config?: SyncConfig) {
    const cfg = config ?? loadPaperlessConfig();
    const result = await paperlessUploadDocument(input, cfg);
    const doc = await getDocument(result.documentId);
    return {
        document_id: result.documentId,
        created: result.created,
        duplicate: !result.created,
        filename: result.filename,
        custom_fields_applied: result.customFieldsApplied,
        document: summarizeDocument(doc, cfg),
    };
}

export interface CreateCorrespondentInput {
    name: string;
    match?: string;
    matchingAlgorithm?: number;
    isInsensitive?: boolean;
}

/** Create a correspondent, or answer the existing one of that name (case-insensitive). */
export async function createPaperlessCorrespondent(input: CreateCorrespondentInput) {
    const name = input.name?.trim();
    if (!name) throw new Error(_('The name is required.'));
    const existing = (await fetchAllPages((page, pageSize) => listCorrespondents({ page, page_size: pageSize }))).find(
        (c) => c.name?.trim().toLowerCase() === name.toLowerCase(),
    );
    if (existing) return { id: existing.id, name: existing.name, created: false };
    const created = await createCorrespondent({
        name,
        match: input.match,
        matching_algorithm: input.matchingAlgorithm,
        is_insensitive: input.isInsensitive,
    });
    return { id: created.id, name: created.name, created: true };
}

/** How many invoice documents are processed: with an invoice number, with a Qonto match. */
export async function paperlessProcessingStatus(
    documentType: 'incoming_invoice' | 'outgoing_invoice' | 'all' = 'all',
    config?: SyncConfig,
) {
    const cfg = config ?? loadPaperlessConfig();
    const typeIds: number[] = [];
    if (documentType === 'all' || documentType === 'incoming_invoice') {
        if (cfg.document_type_ids.incoming_invoice > 0) typeIds.push(cfg.document_type_ids.incoming_invoice);
    }
    if (documentType === 'all' || documentType === 'outgoing_invoice') {
        if (cfg.document_type_ids.outgoing_invoice > 0) typeIds.push(cfg.document_type_ids.outgoing_invoice);
    }

    let total = 0;
    let withInvoiceNumber = 0;
    let withQontoMatch = 0;
    for (const typeId of typeIds) {
        const docs = await fetchAllPages((page, pageSize) =>
            listDocuments({ document_type_id: typeId, page, page_size: pageSize, ordering: 'id' }),
        );
        total += docs.length;
        for (const doc of docs) {
            if (hasSyncField(doc, cfg.custom_field_ids.invoice_number)) withInvoiceNumber++;
            if (hasSyncField(doc, cfg.custom_field_ids.qonto_transaction_id)) withQontoMatch++;
        }
    }

    return {
        total,
        with_invoice_number: withInvoiceNumber,
        without_invoice_number: total - withInvoiceNumber,
        with_qonto_match: withQontoMatch,
        without_qonto_match: total - withQontoMatch,
    };
}
