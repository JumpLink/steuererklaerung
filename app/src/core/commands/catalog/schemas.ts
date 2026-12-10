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
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    /** The text that identifies the booking („Muster"). */
    pattern: z.string().min(1).describe('The text that identifies the booking — a substring of the booking text.'),
    /** The category the pattern means. */
    category: z.string().min(1).describe('The category the pattern means (the bookkeeping category).'),
    /** Patterns that must NOT match this rule. */
    exceptions: z.array(z.string()).optional().describe('Patterns that must NOT match this rule.'),
});

/**
 * One child's data for the Anlage Kind.
 *
 * The child is validated against the CORE's own schema (`EstKindSchema`), so the catalog and the
 * ELSTER config parse the same shape — one schema, so the two cannot drift.
 */
export const kindInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    kind: EstKindSchema.describe("The child's data."),
});

/** One filing register entry. */
export const filingInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    kind: z.string().min(1).describe("The child's data."),
    period: z
        .string()
        .min(1)
        .describe("The filing period, as the ELSTER form names it (for example '2025-01' for a quarter)."),
    filedAt: z
        .string()
        .nullable()
        .optional()
        .describe('When the return was filed (ISO date). Omit if it is not known.'),
    paidAt: z.string().nullable().optional().describe('When the return was paid (ISO date). Omit if it is not known.'),
    amount: z.number().nullable().optional().describe('The amount in cents.'),
    declaredAmount: z.number().nullable().optional().describe('The declared amount in cents.'),
    surcharge: z.number().nullable().optional().describe('The surcharge (Säumniszuschlag) in cents.'),
    assessedAmount: z.number().nullable().optional().describe('The assessed amount in cents.'),
    assessedAt: z.string().nullable().optional().describe('When the assessment arrived (ISO date).'),
    note: z.string().nullable().optional().describe('A free-text note.'),
});

/** The receipt ⇄ booking decision. */
export const confirmBelegInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    documentId: documentIdSchema.describe('The id of the document in the DMS (a number for Paperless).'),
    txId: txIdSchema.describe('The id of the transaction (the booking).'),
    category: z.string().optional().describe('The category the pattern means (the bookkeeping category).'),
    note: z.string().optional().describe('A free-text note.'),
    aiNote: z.string().nullable().optional().describe("The assistant's own reasoning for the suggestion."),
});

/** Everything needed to take one receipt decision back. */
export const undoBelegInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    documentId: documentIdSchema.describe('The id of the document in the DMS (a number for Paperless).'),
    txId: txIdSchema.describe('The id of the transaction (the booking).'),
    wasLinked: z.boolean().describe('True when the receipt was linked to the transaction before the confirm.'),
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
        .nullable()
        .describe("The booking's ledger decision before the confirm; null when there was none."),
    paperless: z
        .object({
            previousCategoryRaw: z.union([z.string(), z.number()]).nullable(),
            wroteCategory: z.boolean(),
            hadKiTag: z.boolean(),
        })
        .optional()
        .describe('What the confirm changed in Paperless, so the Undo can change it back.'),
});

/** The intake proposal the assistant built and the person approved. */
export const applyProposalInput = z.object({
    /** The proposal itself — the topic, the answers and the kind the topic wants. */
    proposal: z
        .object({
            topicId: z.string().min(1).describe('The intake topic the proposal belongs to.'),
            titel: z.string().optional().describe("The topic's title."),
            answers: answersSchema.describe('The answers the person gave, by question id.'),
            kindIdnr: z.string().optional().describe('The kind (Kind) the topic wants, by its number.'),
            vorschau: z.unknown().optional().describe('The preview the topic rendered.'),
        })
        .describe('The proposal itself — the topic, the answers and the kind the topic wants.'),
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    year: z.number().int().describe('The tax year, as a four-digit number.'),
});

/** The document's field values a „Als Regel merken" rule is derived from. */
export const documentValuesInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    doc: z
        .object({
            correspondent: z.string().nullable().describe("The document's correspondent (the sender or the receiver)."),
            documentType: z.string().nullable().describe("The document's type."),
            category: z.string().nullable().describe('The category the pattern means (the bookkeeping category).'),
            direction: z
                .enum(['incoming', 'outgoing'])
                .nullable()
                .describe("Which way the document goes: 'incoming' (a receipt) or 'outgoing' (an invoice)."),
        })
        .describe('The document the rule is derived from — its own field values.'),
    /** The person's own pattern, when they overrode the derived one. */
    pattern: z.string().optional().describe('The text that identifies the booking — a substring of the booking text.'),
});

/** One receipt upload. */
export const storeReceiptInput = z.object({
    /** The entity whose DMS receives the receipt — the provider is resolved from it. */
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    bytes: z.instanceof(Uint8Array).describe("The file's bytes."),
    filename: z.string().min(1).describe("The file's name, with its extension."),
    mimeType: z.string().optional().describe("The file's MIME type, for example 'application/pdf'."),
    viewYear: z.number().optional().describe('The year the receipt belongs to, for the EÜR.'),
    linkTxId: z.string().optional().describe('The transaction the receipt is linked to. Omit to store it unlinked.'),
    today: z.string().optional().describe("Today's date (ISO). Omit for the current day."),
    rules: z.array(z.unknown()).optional().describe('The document rules.'),
    /** Where the file came from, when not from the person's own hand (a mail). */
    source: z.string().optional().describe("Where the file came from, when not from the person's own hand."),
});

/** One draft invoice. */
export const outgoingInvoiceInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    /** The invoice data — the provider's own shape. */
    input: z.record(z.string(), z.unknown()).describe('The data of the thing to write.'),
    /** The draft to update; omit to create one. */
    id: z.string().optional().describe('The id of the thing to change.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
    links: z
        .object({
            projectId: z.string().nullable().optional(),
            timeEntryIds: z.array(z.string()).optional(),
        })
        .optional()
        .describe('What the draft is linked to: the project and the time entries it bills.'),
});

/** The recurring schedules' reconciliation. */
export const reconcileRecurringInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    dryRun: z.boolean().optional().describe('Only report what would change; write nothing.'),
    /** The invoice list the caller already fetched. */
    invoices: z.array(z.unknown()).optional().describe('The invoice list the caller already fetched.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** The classification run over the DMS documents. */
export const classifyDocumentsInput = z.object({
    entityId: z
        .string()
        .optional()
        .describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    documentIds: z.array(z.string()).optional().describe('The documents to classify. Omit for all of them.'),
    /** Only documents of this Paperless document type. */
    documentTypeId: z.number().optional().describe('Only documents of this Paperless document type (its numeric id).'),
    /** Only documents without a document type. */
    unclassified: z.boolean().optional().describe('Only documents that have no document type yet.'),
    /** Skip documents where the AI confirms the current type. */
    onlyWrong: z.boolean().optional().describe('Skip the documents where the AI confirms the current type.'),
    dryRun: z.boolean().optional().describe('Only report what would change; write nothing.'),
    limit: z.number().optional().describe('The maximum number of documents to look at.'),
    signal: z.unknown().optional().describe('An abort signal.'),
});

/** The mail fetch for one entity. */
export const mailFetchInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
});

/** The account sync. */
export const syncTransactionsInput = z.object({
    /** Which source to sync; omit for all of them. */
    account: z.string().optional().describe('Which source to sync; omit for all of them.'),
});

/** The account disconnect. */
export const removeConnectionInput = z.object({
    accountKey: z.string().min(1).describe("The account's key, as the manifest names it."),
    /** `delete-all` removes the data too, `stop-sync` keeps it. */
    mode: z.enum(['delete-all', 'stop-sync']).describe("What to do with the account's data."),
});

/** The filing snapshot. */
export const createSnapshotInput = z.object({
    entity: z.string().min(1).describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    year: z.number().int().describe('The tax year, as a four-digit number.'),
    formType: z.string().min(1).describe("The ELSTER form's type, for example 'ESt_5'."),
    quarter: z.number().optional().describe('The quarter of a quarterly return (1 to 4).'),
    month: z.number().optional().describe('The month of a monthly return (1 to 12).'),
    berichtigt: z.boolean().optional().describe('True for a corrected return.'),
});

/** The human release of a snapshot. */
export const signOffInput = z.object({
    entity: z.string().min(1).describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    year: z.number().int().describe('The tax year, as a four-digit number.'),
    formType: z.string().min(1).describe("The ELSTER form's type, for example 'ESt_5'."),
    period: z
        .string()
        .nullable()
        .optional()
        .describe("The filing period, as the ELSTER form names it (for example '2025-01' for a quarter)."),
    snapshotId: z.string().optional().describe('The id of the filing snapshot to sign or submit.'),
    signedBy: z.string().optional().describe('Who signed the prepared return.'),
    note: z.string().optional().describe('A free-text note.'),
});

/** The ELSTER transmission. */
export const submitFilingInput = z.object({
    entity: z.string().min(1).describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    year: z.number().int().describe('The tax year, as a four-digit number.'),
    formType: z.string().min(1).describe("The ELSTER form's type, for example 'ESt_5'."),
    period: z
        .string()
        .nullable()
        .optional()
        .describe("The filing period, as the ELSTER form names it (for example '2025-01' for a quarter)."),
    mode: z.enum(['test', 'live']).describe("What to do with the account's data."),
    keystorePath: z.string().optional().describe('The path of the ELSTER keystore (the .pfx file).'),
    /** The keystore PIN — used for this call only, never stored. */
    pin: z.string().describe('The keystore PIN — used for this call only, never stored.'),
    snapshotId: z.string().optional().describe('The id of the filing snapshot to sign or submit.'),
    allowLive: z.boolean().optional().describe('True to allow the LIVE transmission (not only the test one).'),
    isCorrection: z.boolean().optional().describe('True for a corrected return.'),
    submittedBy: z.string().optional().describe('Who submitted the return.'),
});

/** The manifest entity patch. */
export const updateEntityInput = z.object({
    id: z.string().min(1).describe('The id of the thing to change.'),
    patch: z
        .object({
            name: z.string().optional().describe('The display name.'),
            kind: z.string().optional().describe("The child's data."),
            accounts: z.array(z.string()).optional().describe('The account keys the entity owns.'),
        })
        .describe('The fields to change. Fields you leave out are preserved.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** The manifest account assignment. */
export const assignAccountInput = z.object({
    key: z.string().min(1).describe('The account key, as the manifest names it.'),
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** The document rule list. */
export const saveDokumentRegelnInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    rules: z
        .array(
            z.object({
                muster: z.string().describe('The text that identifies the document.'),
                kategorie: z.string().optional().describe('The category the document belongs to.'),
                richtung: z
                    .enum(['incoming', 'outgoing'])
                    .optional()
                    .describe("Which way the document goes: 'incoming' or 'outgoing'."),
                feld: z.string().optional().describe('The document field the rule fills.'),
                ausnahmen: z.array(z.string()).optional().describe('Patterns that must NOT match this rule.'),
            }),
        )
        .describe('The document rules.'),
});

/** The classification decision on one booking. */
export const classificationDecisionInput = z.object({
    transactionId: z.string().min(1).describe('The id of the transaction (the booking).'),
    category: z.string().nullable().optional().describe('The category the pattern means (the bookkeeping category).'),
    note: z.string().nullable().optional().describe('A free-text note.'),
    decidedBy: z.string().nullable().optional().describe('Who took the decision.'),
    status: z.enum(['open', 'suggested', 'confirmed']).optional().describe("The decision's status."),
    source: z.string().nullable().optional().describe("Where the file came from, when not from the person's own hand."),
    documentId: z
        .number()
        .nullable()
        .optional()
        .describe('The id of the document in the DMS (a number for Paperless).'),
    aiNote: z.string().nullable().optional().describe("The assistant's own reasoning for the suggestion."),
    aiNoteAccepted: z
        .boolean()
        .nullable()
        .optional()
        .describe("True when the person accepted the assistant's reasoning."),
});

/** The receipt's metadata update. */
export const updateReceiptMetadataInput = z.object({
    /** The entity whose DMS holds the receipt — the provider is resolved from it. */
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    documentId: documentIdSchema.describe('The id of the document in the DMS (a number for Paperless).'),
    patch: z.record(z.string(), z.unknown()).describe('The fields to change. Fields you leave out are preserved.'),
});

/** The document ⇄ booking link. */
export const linkDocumentInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    documentId: documentIdSchema.describe('The id of the document in the DMS (a number for Paperless).'),
    txId: txIdSchema.describe('The id of the transaction (the booking).'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** The automatic linking of the open receipts. */
export const autoLinkInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    txIds: z.array(txIdSchema).describe('The transactions to link.'),
    dryRun: z.boolean().optional().describe('Only report what would change; write nothing.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** One project's data. */
export const projectInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    input: z
        .object({
            id: z.string().optional().describe('The id of the thing to change.'),
            name: z.string().describe('The display name.'),
            contactId: z.string().describe('The contact the thing belongs to.'),
            domains: z.array(z.string()).optional().describe('The domains the contact is reachable at.'),
            contactPerson: z
                .object({
                    greeting: z
                        .string()
                        .nullable()
                        .optional()
                        .describe("The greeting to use ('Hallo' or 'Guten Tag')."),
                    firstName: z.string().nullable().optional().describe("The person's first name."),
                    formality: z
                        .enum(['du', 'sie'])
                        .nullable()
                        .optional()
                        .describe("Whether the contact is addressed with 'du' or 'Sie'."),
                })
                .optional()
                .describe('The person at the contact.'),
            notes: z.string().nullable().optional().describe('A free-text note.'),
            mailTemplateId: z.string().nullable().optional().describe('The letter template to use.'),
        })
        .describe('The data of the thing to write.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** One project's patch. */
export const projectPatchInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    id: z.string().min(1).describe('The id of the thing to change.'),
    patch: z
        .object({
            name: z.string().optional().describe('The display name.'),
            contactId: z.string().optional().describe('The contact the thing belongs to.'),
            domains: z.array(z.string()).optional().describe('The domains the contact is reachable at.'),
            contactPerson: z
                .object({
                    greeting: z
                        .string()
                        .nullable()
                        .optional()
                        .describe("The greeting to use ('Hallo' or 'Guten Tag')."),
                    firstName: z.string().nullable().optional().describe("The person's first name."),
                    formality: z
                        .enum(['du', 'sie'])
                        .nullable()
                        .optional()
                        .describe("Whether the contact is addressed with 'du' or 'Sie'."),
                })
                .optional()
                .describe('The person at the contact.'),
            notes: z.string().nullable().optional().describe('A free-text note.'),
            mailTemplateId: z.string().nullable().optional().describe('The letter template to use.'),
        })
        .describe('The fields to change. Fields you leave out are preserved.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** The removal of one project. */
export const removeProjectInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    id: z.string().min(1).describe('The id of the thing to change.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** The invoice from the booked hours. */
export const billTimeInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    contactId: z.string().min(1).describe('The contact the thing belongs to.'),
    project: z.string().optional().describe('The project the work belongs to (its name).'),
    from: z.string().optional().describe('The first day of the period, as an ISO date.'),
    to: z.string().optional().describe('The last day of the period, as an ISO date.'),
    hourlyRate: z.number().describe('The hourly rate in cents.'),
    vatRate: z.number().describe('The VAT rate in percent (for example 19).'),
    roundToMinutes: z.number().optional().describe('Round the booked duration to this many minutes.'),
    issueDate: z.string().optional().describe("The invoice's date, as an ISO date."),
    dueDate: z.string().optional().describe("The invoice's due date, as an ISO date."),
});

/** One time entry — the fields the store's `TimeEntryInput` carries. */
const timeEntryFields = z.object({
    id: z.string().optional().describe('The id of the thing to change.'),
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    contactId: z.string().nullable().optional().describe('The contact the thing belongs to.'),
    project: z.string().describe('The project the work belongs to (its name).'),
    projectId: z
        .string()
        .nullable()
        .optional()
        .describe('The manifest project the thing belongs to. null clears the assignment.'),
    description: z.string().nullable().optional().describe('What was done.'),
    startedAt: z.string().describe('When the work started, as an ISO date-time.'),
    endedAt: z.string().nullable().optional().describe('When the work ended, as an ISO date-time.'),
    durationSeconds: z.number().nullable().optional().describe('The worked seconds.'),
    billable: z.boolean().optional().describe('True when the entry may be billed.'),
    invoiceId: z.string().nullable().optional().describe('The invoice the entry was billed with.'),
    source: z.string().optional().describe("Where the file came from, when not from the person's own hand."),
    externalId: z.string().nullable().optional().describe('The id the source system gave the entry.'),
    note: z.string().nullable().optional().describe('A free-text note.'),
});

/** The start of the timer. */
export const startTrackingInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    project: z.string().describe('The project the work belongs to (its name).'),
    projectId: z
        .string()
        .nullable()
        .optional()
        .describe('The manifest project the thing belongs to. null clears the assignment.'),
    description: z.string().nullable().optional().describe('What was done.'),
    contactId: z.string().nullable().optional().describe('The contact the thing belongs to.'),
    startedAt: z.string().optional().describe('When the work started, as an ISO date-time.'),
    billable: z.boolean().optional().describe('True when the entry may be billed.'),
});

/** The stop of the timer. */
export const stopTrackingInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    id: z.string().optional().describe('The id of the thing to change.'),
    endedAt: z.string().optional().describe('When the work ended, as an ISO date-time.'),
});

/** One new time entry. */
export const addTimeEntryInput = timeEntryFields;

/** One time entry's patch (the id is what makes it an update). */
export const updateTimeEntryInput = timeEntryFields.extend({ id: z.string().min(1) });

/** The removal of one time entry. */
export const removeTimeEntryInput = z.object({
    id: z.string().min(1).describe('The id of the thing to change.'),
});

/** The assignment of a time entry to a manifest project. */
export const assignTimeProjectInput = z.object({
    id: z.string().min(1).describe('The id of the thing to change.'),
    projectId: z.string().nullable().describe('The manifest project the thing belongs to. null clears the assignment.'),
});

// ── The manifest (the config file) ────────────────────────────────────────────────────────────────
// The manifest is a local file. `local`.

/** The app settings (assistant + MCP) written into the manifest's `app` section. */
export const appSettingsInput = z.object({
    settings: z
        .object({
            assistant: z
                .object({
                    enabled: z.boolean().describe('True when the assistant is on.'),
                    autonomy: z
                        .enum(['autonomous', 'confirm-writes', 'read-only'])
                        .describe('How far the assistant may act on its own.'),
                })
                .describe("The assistant's settings."),
            mcp: z.record(z.string(), z.unknown()).describe('The MCP tool groups, by name, with their settings.'),
            lernmodus: z.boolean().describe('True to show the plain-German explanations in every view.'),
            sync: z.record(z.string(), z.unknown()).describe('The sync intervals.'),
        })
        .describe('The app settings.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** The entity's ELSTER tax number. */
export const elsterTaxNumberInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    taxNumber: z.string().describe('The tax number (Steuernummer).'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** The entity's ELSTER Stammdaten (Betrieb) block. */
export const elsterBetriebInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    betrieb: z.record(z.string(), z.unknown()).describe('The business details (the Stammdaten block).'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** The entity's USt-Jahreserklärung parameters. */
export const elsterUsteInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    uste: z.object({ prepaid_vat: z.number() }).describe('The VAT year-end figures.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** The entity's top-level filing flags. */
export const elsterFlagsInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    flags: z
        .object({
            test_mode: z.boolean().optional().describe('True to file in the ELSTER test mode.'),
            taxation_basis: z
                .enum(['ist', 'soll'])
                .optional()
                .describe("Whether the VAT is on the receipts or on the invoices ('ist' or 'soll')."),
            ust_dauerfristverlaengerung: z.boolean().optional().describe('True to extend the VAT filing deadline.'),
            ust_va_befreit: z
                .boolean()
                .optional()
                .describe('True when the entity is exempt from the VAT year-end return.'),
            deadline_extension_months: z
                .number()
                .optional()
                .describe('How many months the filing deadline is extended by.'),
        })
        .describe('The filing flags.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/**
 * A JSON merge patch on one entity's raw manifest section.
 *
 * The callback seam (`mutateElsterConfig` / `mutateEstConfig`) cannot cross a command envelope: a
 * command's input is JSON and a function is not. The patch is the data-shaped twin — `null`
 * deletes a key, an object merges deeply, everything else replaces.
 */
export const entitySectionPatchInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    section: z
        .enum(['elster', 'est'])
        .describe("Which manifest section to patch: 'elster' (the tax return) or 'est' (the private income tax)."),
    patch: z.record(z.string(), z.unknown()).describe('The fields to change. Fields you leave out are preserved.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** The entity's country and tax module. */
export const entityCountryInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    country: z.string().min(1).describe("The country the entity is in (an ISO country code, for example 'DE')."),
    taxModule: z.string().min(1).describe('The tax module the country implies.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** The entity's DMS config (the Paperless token is write-only — blank keeps the stored one). */
export const entityDmsInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    update: z
        .object({
            type: z.enum(['builtin', 'paperless']).describe('Which provider to use.'),
            paperlessUrl: z.string().optional().describe('The Paperless-ngx base URL.'),
            paperlessToken: z.string().optional().describe('The Paperless-ngx API token. Empty keeps the stored one.'),
        })
        .describe('The values to write.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** The entity's outgoing-invoicing config. */
export const entityInvoicingInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    update: z
        .object({
            type: z.enum(['qonto', 'self']).describe('Which provider to use.'),
            iban: z.string().optional().describe('The IBAN the outgoing invoices use.'),
            paymentTermsDays: z.number().optional().describe('The payment term in days.'),
            defaultHeader: z.string().optional().describe("The letter's default opening."),
            defaultClosing: z.string().optional().describe("The letter's default closing."),
            defaultHeaderSie: z.string().optional().describe("The letter's default opening in the formal address."),
            defaultClosingSie: z.string().optional().describe("The letter's default closing in the formal address."),
            selfNumberPrefix: z.string().optional().describe('The prefix of the own invoice numbers.'),
            selfIssuer: z.record(z.string(), z.unknown()).optional().describe('The own issuer details.'),
            mail: z
                .record(z.string(), z.unknown())
                .nullable()
                .optional()
                .describe('The mail account. null removes it.'),
            mailTemplates: z.array(z.record(z.string(), z.unknown())).optional().describe('The letter templates.'),
            defaultMailTemplate: z
                .string()
                .nullable()
                .optional()
                .describe('The letter template used when none is chosen.'),
        })
        .describe('The values to write.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** The entity's private-ESt `person` block. */
export const estPersonInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    patch: z.record(z.string(), z.unknown()).describe('The fields to change. Fields you leave out are preserved.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** One year of the entity's private-ESt rows. */
export const estJahrInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    jahr: z.number().int().describe('The tax year, as a four-digit number.'),
    patch: z.record(z.string(), z.unknown()).describe('The fields to change. Fields you leave out are preserved.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});
