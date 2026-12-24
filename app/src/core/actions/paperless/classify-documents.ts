/**
 * Classify Paperless documents using LLM: analyze OCR content and assign the
 * best-matching document type from the full list of available types.
 */

import {
    listDocuments,
    updateDocument,
    listDocumentTypes,
    type Document,
    type DocumentType,
} from '@steuererklaerung/paperless';
import { z } from 'zod';
import { completeJson, getLLMProvider } from '../../clients/llm/index.ts';
import { AiJobError } from '../../clients/llm/job-error.ts';
import { DEFAULTS } from '../../constants.ts';
import { getLogger } from '../../lib/logger.ts';
import { fetchAllPages } from '@steuererklaerung/paperless';
import { DOCUMENT_CLASSIFICATION_SYSTEM_PROMPT, buildDocumentClassificationUserPrompt } from '../../lib/prompts.ts';
import { recordFailure, type WithFailures } from './failures.ts';

const log = getLogger('paperless-classify-documents');

const MAX_CONTENT_LENGTH = DEFAULTS.LLM_MAX_CONTENT_LENGTH;
const THROTTLE_MS = DEFAULTS.API_THROTTLE_MS;

const ClassificationResultSchema = z.object({
    document_type_id: z.number().int().nullable(),
    confidence: z.enum(['high', 'medium', 'low']),
    reason: z.string(),
});

export type ClassificationResult = z.output<typeof ClassificationResultSchema>;

export interface ClassifyDocumentsOptions {
    /** Only these documents; the other filters narrow them further. */
    documentIds?: readonly number[];
    /** Only process documents of this type (e.g. to re-classify all incoming invoices). */
    documentTypeId?: number;
    /** Only process documents without a document type. */
    unclassified?: boolean;
    /** When true, skip documents where the LLM confirms the current type. */
    onlyWrong?: boolean;
    dryRun?: boolean;
    limit?: number;
    /** Cancels the run: the AI call in flight fails as cancelled and no further document is started. */
    signal?: AbortSignal;
}

/** What the AI said about one document, and whether the document got the new type. */
export interface ClassifiedDocument {
    documentId: number;
    title: string | null;
    fileName: string | null;
    previousTypeId: number | null;
    previousTypeName: string | null;
    newTypeId: number | null;
    newTypeName: string | null;
    confidence: string;
    reason: string;
    /** True when the document gets the new type — in a dry run: would get it. */
    changed: boolean;
    /** True when the new type was written. */
    updated: boolean;
}

export interface ClassifyDocumentsResult extends WithFailures {
    processed: number;
    changed: number;
    unchanged: number;
    skipped: number;
    documents: ClassifiedDocument[];
}

/**
 * Classify documents: send OCR content to LLM with full list of document types,
 * update document_type if the LLM suggests a different one.
 *
 * The type stays as it is when the AI is unsure (`low`), names no type or names one that does not
 * exist: "none of these fits" is no reason to take away the type somebody gave the document.
 */
export async function classifyDocuments(options: ClassifyDocumentsOptions = {}): Promise<ClassifyDocumentsResult> {
    const provider = getLLMProvider();

    // Load all document types
    const allTypes = await fetchAllPages<DocumentType>((page, pageSize) =>
        listDocumentTypes({ page_size: pageSize, page }),
    );
    const typeMap = new Map(allTypes.map((t) => [t.id, t]));

    // Collect candidate documents (full objects, not just IDs — avoids double-fetch)
    const wanted = options.documentIds && new Set(options.documentIds);
    const docs = (await collectDocuments(options)).filter((doc) => !wanted || wanted.has(doc.id));

    const result: ClassifyDocumentsResult = {
        processed: 0,
        changed: 0,
        unchanged: 0,
        skipped: 0,
        errors: 0,
        failures: [],
        documents: [],
    };

    const limit = options.limit ?? Infinity;
    let count = 0;

    for (const doc of docs) {
        if (count >= limit || options.signal?.aborted) break;

        const content = doc.content?.trim();
        if (!content) {
            log.info(`Document ${doc.id} has no OCR content, skipping.`);
            result.skipped += 1;
            continue;
        }

        count += 1;
        result.processed += 1;

        const contentForLlm = content.length > MAX_CONTENT_LENGTH ? content.slice(0, MAX_CONTENT_LENGTH) : content;

        const currentType = doc.document_type != null ? (typeMap.get(doc.document_type) ?? null) : null;

        let classification: ClassificationResult;
        try {
            const userPrompt = buildDocumentClassificationUserPrompt(
                contentForLlm,
                allTypes.map((t) => ({ id: t.id, name: t.name })),
                currentType ? { id: currentType.id, name: currentType.name } : null,
            );
            classification = (
                await completeJson(provider, {
                    system: DOCUMENT_CLASSIFICATION_SYSTEM_PROMPT,
                    user: userPrompt,
                    maxTokens: 256,
                    schema: ClassificationResultSchema,
                    ...(options.signal ? { signal: options.signal } : {}),
                })
            ).value;
        } catch (e) {
            if (e instanceof AiJobError && e.kind === 'cancelled') throw e;
            log.error(`LLM failed for document ${doc.id}: ${e instanceof Error ? e.message : e}`);
            recordFailure(result, doc.id, e);
            continue;
        }

        const newTypeId = classification.document_type_id;
        const newType = newTypeId != null ? (typeMap.get(newTypeId) ?? null) : null;
        const confirmed = newTypeId === (doc.document_type ?? null);
        const changed = newType != null && !confirmed && classification.confidence !== 'low';

        if (options.onlyWrong && confirmed) {
            result.unchanged += 1;
            continue;
        }

        const info: ClassifiedDocument = {
            documentId: doc.id,
            title: doc.title ?? null,
            fileName: doc.original_file_name ?? null,
            previousTypeId: doc.document_type ?? null,
            previousTypeName: currentType?.name ?? null,
            newTypeId,
            newTypeName: newType?.name ?? null,
            confidence: classification.confidence,
            reason: classification.reason,
            changed,
            updated: false,
        };

        if (changed && !options.dryRun) {
            try {
                await updateDocument(doc.id, { document_type: newTypeId });
                info.updated = true;
                result.changed += 1;
            } catch (e) {
                log.error(`Failed to update document ${doc.id}: ${e instanceof Error ? e.message : e}`);
                recordFailure(result, doc.id, e);
                continue;
            }
        } else if (changed) {
            result.changed += 1;
        } else {
            result.unchanged += 1;
        }

        result.documents.push(info);

        if (THROTTLE_MS > 0 && !options.dryRun) {
            await new Promise((r) => setTimeout(r, THROTTLE_MS));
        }
    }

    return result;
}

/**
 * Collect documents to classify. Returns full Document objects to avoid
 * a second getDocument() call per document in the main loop.
 */
async function collectDocuments(options: ClassifyDocumentsOptions): Promise<Document[]> {
    if (options.documentTypeId != null) {
        return fetchAllPages((page, pageSize) =>
            listDocuments({ document_type_id: options.documentTypeId!, page_size: pageSize, page }),
        );
    }

    if (options.unclassified) {
        const docs = await fetchAllPages((page, pageSize) => listDocuments({ page_size: pageSize, page }));
        return docs.filter((d) => d.document_type == null);
    }

    return fetchAllPages((page, pageSize) => listDocuments({ page_size: pageSize, page }));
}
