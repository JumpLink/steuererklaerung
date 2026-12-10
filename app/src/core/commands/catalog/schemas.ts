/**
 * The input schemas of the core write actions (ADR 0006 step 1d).
 *
 * A catalog action's input is a **zod object of the core function's arguments**, with the
 * arguments as NAMED fields in camelCase — never positional. A command travels through a journal
 * and may be replayed by another device months later: positional arguments would make the input
 * unreadable and reorderable, and the field names are what the schema version protects.
 *
 * The schemas are deliberately permissive where the underlying core function is permissive
 * (`z.record(z.unknown())` for free-form answers, `z.any()` where a core value is itself a
 * structured blob). What they DO pin down is the shape a reader can rely on: the ids, the names
 * and the flags. That is what makes "the input does not fit" a useful rejection instead of a
 * shrug.
 */

import { z } from 'zod';

import { EstKindSchema } from '../../config/schema/est.ts';

/** A free-form answer map (the assistant's intake answers, the document's field values). */
export const answersSchema = z.record(z.string(), z.unknown());

/** The identity of an entity in the manifest. */
export const entityIdSchema = z.string().min(1);

/**
 * The manifest path.
 *
 * Omitted means "the app's own manifest" — the default of every core action. It is in the schema
 * because the tests need a manifest of their own and a command may name another one.
 */
export const manifestPathSchema = z.string().min(1).optional();

/** The store's transaction id. */
export const txIdSchema = z.string().min(1);

/** The DMS document id (numeric for Paperless, a uuid for the built-in DMS). */
export const documentIdSchema = z.string().min(1);

/** A classification rule's pattern and category. */
export const rememberRuleInput = z.object({
    entityId: entityIdSchema,
    /** The text that identifies the booking („Muster"). */
    pattern: z.string().min(1),
    /** The category the pattern means. */
    category: z.string().min(1),
    /** Patterns that must NOT match this rule. */
    exceptions: z.array(z.string()).optional(),
});

/**
 * One child's data for the Anlage Kind.
 *
 * The child is validated against the CORE's own schema (`EstKindSchema`), so the catalog and the
 * ELSTER config parse the same shape — one schema, so the two cannot drift.
 */
export const kindInput = z.object({
    entityId: entityIdSchema,
    kind: EstKindSchema,
});

/** One filing register entry. */
export const filingInput = z.object({
    entityId: entityIdSchema,
    kind: z.string().min(1),
    period: z.string().min(1),
    filedAt: z.string().nullable().optional(),
    paidAt: z.string().nullable().optional(),
    amount: z.number().nullable().optional(),
    declaredAmount: z.number().nullable().optional(),
    surcharge: z.number().nullable().optional(),
    assessedAmount: z.number().nullable().optional(),
    assessedAt: z.string().nullable().optional(),
    note: z.string().nullable().optional(),
});

/** The receipt ⇄ booking decision. */
export const confirmBelegInput = z.object({
    entityId: entityIdSchema,
    documentId: documentIdSchema,
    txId: txIdSchema,
    category: z.string().optional(),
    note: z.string().optional(),
    aiNote: z.string().nullable().optional(),
});

/** Everything needed to take one receipt decision back. */
export const undoBelegInput = z.object({
    entityId: entityIdSchema,
    documentId: documentIdSchema,
    txId: txIdSchema,
    wasLinked: z.boolean(),
    /** The booking's ledger decision BEFORE the confirm — the Undo restores it verbatim. */
    previousDecision: z
        .object({
            transactionId: z.string(),
            category: z.string().nullable(),
            net: z.number().nullable(),
            vat: z.number().nullable(),
            status: z.enum(['open', 'suggested', 'confirmed']),
            source: z.string().nullable(),
            documentId: z.number().nullable(),
            note: z.string().nullable(),
            aiNote: z.string().nullable(),
            aiNoteAccepted: z.boolean().nullable(),
            decidedAt: z.string().nullable(),
            decidedBy: z.string().nullable(),
        })
        .nullable(),
    paperless: z
        .object({
            previousCategoryRaw: z.union([z.string(), z.number()]).nullable(),
            wroteCategory: z.boolean(),
            hadKiTag: z.boolean(),
        })
        .optional(),
});

/** The intake proposal the assistant built and the person approved. */
export const applyProposalInput = z.object({
    /** The proposal itself — the topic, the answers and the kind the topic wants. */
    proposal: z.object({
        topicId: z.string().min(1),
        titel: z.string().optional(),
        answers: answersSchema,
        kindIdnr: z.string().optional(),
        vorschau: z.unknown().optional(),
    }),
    entityId: entityIdSchema,
    year: z.number().int(),
});

/** The document's field values a „Als Regel merken" rule is derived from. */
export const documentValuesInput = z.object({
    entityId: entityIdSchema,
    doc: z.object({
        correspondent: z.string().nullable(),
        documentType: z.string().nullable(),
        category: z.string().nullable(),
        direction: z.enum(['incoming', 'outgoing']).nullable(),
    }),
    /** The person's own pattern, when they overrode the derived one. */
    pattern: z.string().optional(),
});

/** One receipt upload. */
export const storeReceiptInput = z.object({
    /** The entity whose DMS receives the receipt — the provider is resolved from it. */
    entityId: entityIdSchema,
    bytes: z.instanceof(Uint8Array),
    filename: z.string().min(1),
    mimeType: z.string().optional(),
    viewYear: z.number().optional(),
    linkTxId: z.string().optional(),
    today: z.string().optional(),
    rules: z.array(z.unknown()).optional(),
    /** Where the file came from, when not from the person's own hand (a mail). */
    source: z.string().optional(),
});

/** One draft invoice. */
export const outgoingInvoiceInput = z.object({
    entityId: entityIdSchema,
    /** The invoice data — the provider's own shape. */
    input: z.record(z.string(), z.unknown()),
    /** The draft to update; omit to create one. */
    id: z.string().optional(),
    path: manifestPathSchema,
    links: z
        .object({
            projectId: z.string().nullable().optional(),
            timeEntryIds: z.array(z.string()).optional(),
        })
        .optional(),
});

/** The recurring schedules' reconciliation. */
export const reconcileRecurringInput = z.object({
    entityId: entityIdSchema,
    dryRun: z.boolean().optional(),
    /** The invoice list the caller already fetched. */
    invoices: z.array(z.unknown()).optional(),
    path: manifestPathSchema,
});

/** The classification run over the DMS documents. */
export const classifyDocumentsInput = z.object({
    entityId: z.string().optional(),
    documentIds: z.array(z.string()).optional(),
    limit: z.number().optional(),
    signal: z.unknown().optional(),
});

/** The mail fetch for one entity. */
export const mailFetchInput = z.object({
    entityId: entityIdSchema,
});

/** The account sync. */
export const syncTransactionsInput = z.object({
    /** Which source to sync; omit for all of them. */
    account: z.string().optional(),
});

/** The account disconnect. */
export const removeConnectionInput = z.object({
    accountKey: z.string().min(1),
    /** `delete-all` removes the data too, `stop-sync` keeps it. */
    mode: z.enum(['delete-all', 'stop-sync']),
});

/** The filing snapshot. */
export const createSnapshotInput = z.object({
    entity: z.string().min(1),
    year: z.number().int(),
    formType: z.string().min(1),
    quarter: z.number().optional(),
    month: z.number().optional(),
    berichtigt: z.boolean().optional(),
});

/** The human release of a snapshot. */
export const signOffInput = z.object({
    entity: z.string().min(1),
    year: z.number().int(),
    formType: z.string().min(1),
    period: z.string().nullable().optional(),
    snapshotId: z.string().optional(),
    signedBy: z.string().optional(),
    note: z.string().optional(),
});

/** The ELSTER transmission. */
export const submitFilingInput = z.object({
    entity: z.string().min(1),
    year: z.number().int(),
    formType: z.string().min(1),
    period: z.string().nullable().optional(),
    mode: z.enum(['test', 'live']),
    keystorePath: z.string().optional(),
    /** The keystore PIN — used for this call only, never stored. */
    pin: z.string(),
    snapshotId: z.string().optional(),
    allowLive: z.boolean().optional(),
    isCorrection: z.boolean().optional(),
    submittedBy: z.string().optional(),
});

/** The manifest entity patch. */
export const updateEntityInput = z.object({
    id: z.string().min(1),
    patch: z.object({
        name: z.string().optional(),
        kind: z.string().optional(),
        accounts: z.array(z.string()).optional(),
    }),
    path: manifestPathSchema,
});

/** The manifest account assignment. */
export const assignAccountInput = z.object({
    key: z.string().min(1),
    entityId: entityIdSchema,
    path: manifestPathSchema,
});

/** The document rule list. */
export const saveDokumentRegelnInput = z.object({
    entityId: entityIdSchema,
    rules: z.array(
        z.object({
            muster: z.string(),
            kategorie: z.string().optional(),
            richtung: z.enum(['incoming', 'outgoing']).optional(),
            feld: z.string().optional(),
            ausnahmen: z.array(z.string()).optional(),
        }),
    ),
});

/** The receipt's metadata update. */
export const updateReceiptMetadataInput = z.object({
    /** The entity whose DMS holds the receipt — the provider is resolved from it. */
    entityId: entityIdSchema,
    documentId: documentIdSchema,
    patch: z.record(z.string(), z.unknown()),
});

/** The document ⇄ booking link. */
export const linkDocumentInput = z.object({
    entityId: entityIdSchema,
    documentId: documentIdSchema,
    txId: txIdSchema,
    path: manifestPathSchema,
});

/** The automatic linking of the open receipts. */
export const autoLinkInput = z.object({
    entityId: entityIdSchema,
    txIds: z.array(txIdSchema),
    dryRun: z.boolean().optional(),
    path: manifestPathSchema,
});
