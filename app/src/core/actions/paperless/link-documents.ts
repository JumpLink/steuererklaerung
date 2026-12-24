/**
 * Link two Paperless documents through their documentlink custom fields (issue #304, step 2c, PR 4).
 *
 * This was the logic of the hand-written `link_documents` MCP tool: an invoice and the Storno that
 * cancels it, or two documents that belong together, are linked in BOTH directions so either side
 * shows the other.
 */

import {
    getCustomFieldValue,
    getDocument,
    mergeCustomFields,
    updateDocument,
    type DocumentWithCustomFields,
} from '@steuererklaerung/paperless';
import { loadPaperlessConfig, type SyncConfig } from '../../config/index.ts';
import { parseDocumentCustomFields } from '../../lib/parsed-custom-fields.ts';
import { _ } from '../../lib/i18n.ts';

export type DocumentRelation = 'cancels' | 'related';

export interface LinkDocumentsInput {
    sourceDocumentId: number;
    targetDocumentId: number;
    relation: DocumentRelation;
}

/** Existing documentlink IDs on a document (array of numbers), or []. */
function existingLinks(doc: DocumentWithCustomFields, fieldId: number): number[] {
    const v = getCustomFieldValue(doc, fieldId);
    if (!Array.isArray(v)) return [];
    return v.filter((x): x is number => typeof x === 'number');
}

/** Union of an existing link list with a new id (deduplicated). */
function withLink(existing: number[], id: number): number[] {
    return existing.includes(id) ? existing : [...existing, id];
}

type FieldEntry = { field: number; value: unknown };

/** Connect two documents bidirectionally. Idempotent: a link that exists is not added twice. */
export async function linkPaperlessDocuments(input: LinkDocumentsInput, config: SyncConfig = loadPaperlessConfig()) {
    const { sourceDocumentId, targetDocumentId, relation } = input;
    const cf = config.custom_field_ids;
    if (sourceDocumentId === targetDocumentId) {
        throw new Error(_('sourceDocumentId and targetDocumentId must differ.'));
    }

    const needed = relation === 'cancels' ? [cf.cancels, cf.cancelled_by] : [cf.related_documents];
    if (needed.some((id) => !id || id <= 0)) {
        throw new Error(
            _('Required documentlink custom field(s) not set up yet. Run "steuer setup_paperless_fields" first.'),
        );
    }

    const [source, target] = await Promise.all([getDocument(sourceDocumentId), getDocument(targetDocumentId)]);

    let sourceEntries: FieldEntry[];
    let targetEntries: FieldEntry[];
    if (relation === 'cancels') {
        sourceEntries = [{ field: cf.cancels, value: withLink(existingLinks(source, cf.cancels), targetDocumentId) }];
        targetEntries = [
            { field: cf.cancelled_by, value: withLink(existingLinks(target, cf.cancelled_by), sourceDocumentId) },
        ];
    } else {
        sourceEntries = [
            {
                field: cf.related_documents,
                value: withLink(existingLinks(source, cf.related_documents), targetDocumentId),
            },
        ];
        targetEntries = [
            {
                field: cf.related_documents,
                value: withLink(existingLinks(target, cf.related_documents), sourceDocumentId),
            },
        ];
    }

    const [updatedSource, updatedTarget] = await Promise.all([
        updateDocument(sourceDocumentId, {
            custom_fields: mergeCustomFields(source.custom_fields ?? [], sourceEntries),
        }),
        updateDocument(targetDocumentId, {
            custom_fields: mergeCustomFields(target.custom_fields ?? [], targetEntries),
        }),
    ]);

    return {
        message: `Linked document ${sourceDocumentId} —(${relation})→ ${targetDocumentId} (bidirectional).`,
        source: {
            id: updatedSource.id,
            title: updatedSource.title,
            custom_fields: parseDocumentCustomFields(updatedSource, config),
        },
        target: {
            id: updatedTarget.id,
            title: updatedTarget.title,
            custom_fields: parseDocumentCustomFields(updatedTarget, config),
        },
    };
}
