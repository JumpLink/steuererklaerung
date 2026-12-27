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

import { FILING_EVENT_TYPES } from '@steuererklaerung/store';

import { IMPORT_FORMATS } from '../../accounts/connections.ts';
import { FILING_FORMS } from '../../actions/elster/filing-keys.ts';
import { EstKindSchema } from '../../config/schema/est.ts';
import { monthSchema, quarterSchema } from './report-scope.ts';

/** A calendar day as text. */
export const isoDay = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .describe('YYYY-MM-DD');

/** A free-form answer map (the assistant's intake answers, the document's field values). */
export const answersSchema = z.record(z.string(), z.unknown());

/** The identity of an entity in the manifest. */
export const entityIdSchema = z
    .string()
    .min(1)
    .describe('The entity (workspace) this write belongs to, by its id in the manifest.');

/**
 * The manifest path.
 *
 * Omitted means "the app's own manifest" — the default of every core action. It is in the schema
 * because the tests need a manifest of their own and a command may name another one.
 */
export const manifestPathSchema = z
    .string()
    .min(1)
    .optional()
    .describe("The manifest file to work on. Omit for the app's own manifest.");

/** The store's transaction id. */
export const txIdSchema = z.string().min(1);

/** The DMS document id (numeric for Paperless, a uuid for the built-in DMS). */
export const documentIdSchema = z.string().min(1).describe('The document, by its id in the DMS.');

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

const FILING_KINDS = 'ustva | ust-jahr | euer | feststellung | gewst | est | dauerfrist | sonstige';
const filingKindSchema = z.string().min(1).describe(`The kind of obligation: ${FILING_KINDS}.`);
const filingPeriodSchema = z.string().min(1).describe('The period: "2026-Q2" | "2026-03" | "2025".');

/** One filing register entry. */
export const filingInput = z.object({
    entityId: entityIdSchema.describe('The workspace entity (gbr|jumplink|privat), by its id in the manifest.'),
    kind: filingKindSchema,
    period: filingPeriodSchema,
    filedAt: z.string().nullable().optional().describe('Submission date YYYY-MM-DD. Omit to keep the recorded one.'),
    paidAt: z.string().nullable().optional().describe('Payment date YYYY-MM-DD. Omit to keep the recorded one.'),
    amount: z
        .number()
        .nullable()
        .optional()
        .describe('The amount actually paid in EUR (signed; may include a Säumniszuschlag; paid/legacy value).'),
    declaredAmount: z
        .number()
        .nullable()
        .optional()
        .describe(
            'Anmeldungssoll (declared Zahllast, Kz 83) in EUR (signed) — drives the annual Vorauszahlungssoll (Z119).',
        ),
    surcharge: z
        .number()
        .nullable()
        .optional()
        .describe('Säumniszuschlag / steuerliche Nebenleistung (§240 AO) in EUR (signed) — NOT USt, never in Z119.'),
    assessedAmount: z.number().nullable().optional().describe('The assessed amount in EUR (signed).'),
    assessedAt: z.string().nullable().optional().describe('When the assessment arrived (YYYY-MM-DD).'),
    note: z.string().nullable().optional().describe('A free-text note.'),
});

/** The key of one filing register entry. */
export const filingKeyInput = z.object({
    entityId: entityIdSchema.describe('The workspace entity (gbr|jumplink|privat), by its id in the manifest.'),
    kind: filingKindSchema,
    period: filingPeriodSchema,
});

/** One document attached to a filing. */
export const attachFilingDocumentInput = filingKeyInput.extend({
    documentRef: z.string().min(1).describe('The document reference, for example "paperless:2777".'),
    role: z
        .enum(['bescheid', 'mahnung', 'uebertragungsprotokoll', 'zahlungsbeleg', 'schreiben', 'sonstiges'])
        .optional()
        .describe('Role of the document (default: sonstiges).'),
    note: z.string().nullable().optional().describe('A free-text note.'),
});

const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** One entry of a filing's timeline. */
export const filingEventInput = filingKeyInput.extend({
    type: z
        .enum(FILING_EVENT_TYPES)
        .describe(
            'query = the tax office asks something; notice = the Bescheid; next-year = what the next return has to do differently.',
        ),
    date: isoDateSchema.describe('The date on the letter or notice (YYYY-MM-DD); for a note, today.'),
    dueDate: isoDateSchema
        .optional()
        .describe(
            'Answer or object by this day (YYYY-MM-DD). Omitted for a notice from 2025 on, the end of the objection period is estimated from its date.',
        ),
    documentRef: z.string().min(1).optional().describe('The letter, for example "paperless:2777".'),
    note: z.string().optional().describe('A short text without amounts or personal data. Required for next-year.'),
    assessedAmount: z
        .number()
        .optional()
        .describe('Only for a notice: the assessed amount in EUR (signed, negative = refund).'),
});

/** What can change on an entry of a filing's timeline. */
export const updateFilingEventInput = z.object({
    id: z.string().min(1).describe('The entry, by its id from list_filing_events.'),
    dueDate: isoDateSchema.nullable().optional().describe('The new deadline (YYYY-MM-DD), or null for none.'),
    note: z.string().nullable().optional().describe('The new text. Omit to keep it.'),
    closedAt: isoDateSchema
        .nullable()
        .optional()
        .describe('The day it was dealt with (YYYY-MM-DD), or null to open it again.'),
});

/** One document↔filing link to take away. */
export const detachFilingDocumentInput = filingKeyInput.extend({
    documentRef: z.string().min(1).describe('The document reference to detach.'),
});

/** A Paperless invoice document to link to a transaction of the local store. */
export const matchDocumentToStoreInput = z.object({
    documentId: z.number().int().describe('The Paperless document id.'),
    storeTransactionId: z
        .string()
        .optional()
        .describe('Exact unified-store transaction id to link (skips the auto-match).'),
    accountKey: z
        .string()
        .optional()
        .describe('Restrict the store search to one accountKey (from summarize_transactions).'),
    maxDayGap: z.number().optional().describe('Max |days| between booking and document date (default 60).'),
    amountTolerance: z.number().optional().describe('Max absolute amount difference in EUR (default 0.01).'),
    force: z.boolean().optional().describe('Re-match even if the document already has a qonto_transaction_id.'),
    dryRun: z.boolean().optional().describe('Report the chosen match without writing.'),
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
    text: z.string().optional().describe('The text of the receipt, when it was already read (a scan).'),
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
    documentIds: z
        .array(z.coerce.number().int())
        .optional()
        .describe('The Paperless ids of the documents to classify. Omit for all of them.'),
    /** Only documents of this Paperless document type. */
    documentTypeId: z.number().optional().describe('Only documents of this Paperless document type (its numeric id).'),
    /** Only documents without a document type. */
    unclassified: z.boolean().optional().describe('Only documents that have no document type yet.'),
    /** Skip documents where the AI confirms the current type. */
    onlyWrong: z.boolean().optional().describe('Return only the documents whose type the AI does not confirm.'),
    dryRun: z.boolean().optional().describe('Only report what would change; write nothing.'),
    limit: z.number().optional().describe('The maximum number of documents to look at.'),
});

/** One contract: the fields the owner fills in. */
export const contractInput = z.object({
    id: z.string().optional().describe('The id of an existing contract. Omit to create a new one.'),
    entityId: z.string().optional().describe('The entity (workspace) the contract belongs to.'),
    name: z.string().optional().describe('The name of the contract.'),
    counterparty: z.string().nullable().optional().describe('The counterparty, as it stands on the statements.'),
    counterpartyRef: z
        .string()
        .nullable()
        .optional()
        .describe('The DMS correspondent of the contract, for example "paperless:42".'),
    contractNumber: z.string().nullable().optional().describe('The contract number.'),
    accountKey: z.string().nullable().optional().describe('The account the contract is paid from.'),
    category: z.string().nullable().optional().describe("The owner's own word for the contract, not a tax category."),
    amount: z.number().nullable().optional().describe('The agreed amount in EUR, positive.'),
    cycle: z
        .enum(['monatlich', 'vierteljaehrlich', 'halbjaehrlich', 'jaehrlich'])
        .nullable()
        .optional()
        .describe('The payment interval.'),
    amountTolerance: z
        .number()
        .nullable()
        .optional()
        .describe('How much a payment may differ from the agreed amount and still be the expected one.'),
    startDate: z.string().nullable().optional().describe('The start date (YYYY-MM-DD).'),
    initialTermMonths: z.number().nullable().optional().describe('The initial term in months.'),
    renewalMonths: z.number().nullable().optional().describe('How many months each renewal adds.'),
    noticeValue: z.number().nullable().optional().describe('The notice period.'),
    noticeUnit: z.enum(['days', 'weeks', 'months']).nullable().optional().describe('The unit of the notice period.'),
    autoRenewal: z.boolean().optional().describe('The contract renews automatically.'),
    endDate: z.string().nullable().optional().describe('The end date (YYYY-MM-DD), once it is known.'),
    paymentMethod: z
        .enum(['lastschrift', 'ueberweisung', 'karte', 'paypal', 'sonstiges'])
        .nullable()
        .optional()
        .describe('How the contract is paid.'),
    creditorId: z.string().nullable().optional().describe('The SEPA creditor identifier of the direct-debit mandate.'),
    mandateReference: z.string().nullable().optional().describe('The reference of the direct-debit mandate.'),
    counterpartyIban: z.string().nullable().optional().describe("The counterparty's IBAN."),
    matchText: z
        .string()
        .nullable()
        .optional()
        .describe('Extra text a booking must contain to belong to the contract.'),
    status: z.enum(['active', 'cancelled', 'ended', 'archived']).optional().describe('The status of the contract.'),
    notes: z.string().nullable().optional().describe('Free text notes.'),
});

/** The decision about one booking of a contract. */
export const contractTransactionInput = z.object({
    contractId: z.string().min(1).describe('The contract the booking belongs to.'),
    transactionId: z.string().min(1).describe('The booking the decision is about.'),
    status: z
        .enum(['linked', 'rejected'])
        .nullable()
        .describe('"linked" = the booking belongs to the contract, "rejected" = not offered again.'),
    decidedBy: z.string().optional().describe('Who decided — a person id, "cli", "mcp" or a model id.'),
});

/** The document that belongs to a contract. */
export const contractDocumentInput = z.object({
    contractId: z.string().min(1).describe('The contract the document belongs to.'),
    documentRef: z.string().min(1).describe('The document, as a DMS reference, for example "paperless:42".'),
    role: z
        .enum(['contract', 'invoice', 'notice', 'confirmation', 'other'])
        .nullable()
        .describe('The role of the document. Null detaches it.'),
});

/** The AI metadata review of the documents. */
export const reviewMetadataInput = z.object({
    force: z.boolean().optional().describe('Review the documents again, even if they were reviewed before.'),
    dryRun: z.boolean().optional().describe('Only report what would change; write nothing.'),
    from: isoDay.optional().describe('Only the documents dated on or after this date (YYYY-MM-DD).'),
    to: isoDay.optional().describe('Only the documents dated on or before this date (YYYY-MM-DD).'),
    documentTypeIds: z
        .array(z.number())
        .optional()
        .describe('Only the documents of these Paperless document types (their numeric ids).'),
    limit: z.number().optional().describe('The maximum number of documents to look at.'),
    query: z.string().optional().describe('Only the documents matching this Paperless query.'),
});

/** The mail fetch for one entity. */
export const mailFetchInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    dryRun: z.boolean().optional().describe('Only count what would be imported; nothing is stored, no cursor moves.'),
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

/** The returns that can be filed. */
export const filingFormSchema = z
    .enum(FILING_FORMS)
    .describe('The return: ustva, euer, uste, gewst, feststellung or est (the private income tax return).');

/** What a USt-VA period means wherever a snapshot is picked by it. */
export const PERIOD_HELP =
    'USt-VA only: which period, e.g. "2025-Q1" or "2025-03". Omit for the annual forms. Without it a USt-VA resolves to the NEWEST snapshot of that form — after a later quarter was captured, that is the wrong one.';

/** The filing snapshot. */
export const createSnapshotInput = z.object({
    entityId: z.string().min(1).describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    year: z.number().int().describe('The tax year, as a four-digit number.'),
    formType: filingFormSchema,
    quarter: quarterSchema,
    month: monthSchema,
    berichtigt: z
        .boolean()
        .optional()
        .describe('USt-VA only: capture a berichtigte Anmeldung (Kz 10 = 1) for a period that was filed already.'),
});

/** The human release of a snapshot. */
export const signOffInput = z.object({
    entityId: z.string().min(1).describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    year: z.number().int().describe('The tax year, as a four-digit number.'),
    formType: filingFormSchema,
    period: z.string().nullable().optional().describe(PERIOD_HELP),
    snapshotId: z.string().optional().describe('The id of the filing snapshot to sign or submit.'),
    signedBy: z.string().optional().describe('Who signed the prepared return.'),
    note: z.string().optional().describe('A free-text note.'),
});

/** The ELSTER transmission. */
export const submitFilingInput = z.object({
    entityId: z.string().min(1).describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    year: z.number().int().describe('The tax year, as a four-digit number.'),
    formType: filingFormSchema,
    period: z.string().nullable().optional().describe(PERIOD_HELP),
    mode: z
        .enum(['test', 'live'])
        .describe(
            "'test' sends with the test flag, and ELSTER discards it. 'live' is the real transmission and also needs allowLive.",
        ),
    keystorePath: z.string().optional().describe('The path of the ELSTER keystore (the .pfx file).'),
    pin: z
        .string()
        .optional()
        .describe(
            'The keystore PIN, used for this call only and never stored. A live transmission always needs it. A test without it uses the one from ELSTER_PIN or the keyring.',
        ),
    snapshotId: z.string().optional().describe('The id of the filing snapshot to sign or submit.'),
    allowLive: z.boolean().optional().describe('True to allow the LIVE transmission (not only the test one).'),
    isCorrection: z.boolean().optional().describe('True when this send corrects a return that was filed already.'),
    submittedBy: z.string().optional().describe('Who submitted the return.'),
});

/** The manifest entity patch. */
export const updateEntityInput = z.object({
    id: z.string().min(1).describe('The id of the thing to change.'),
    patch: z
        .object({
            name: z.string().optional().describe('The display name.'),
            kind: z.string().optional().describe('The kind: gbr, einzelunternehmen, privat, …'),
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

/** One of the needle lists (the terms that mark a booking as one of the entity's own sides). */
export const needleListInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    list: z
        .enum([
            'eigene_konten',
            'privat_gegenseiten',
            'gesellschafter_gegenseiten',
            'ksk_kennungen',
            'erloes_gegenseiten',
        ])
        .describe('Which needle list to replace.'),
    entries: z.array(z.string()).describe('The terms of the list. The whole list is replaced by what you pass.'),
});

/** The supplier → category rules. */
export const aufwandRegelnInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    rules: z
        .array(
            z.object({
                muster: z.string().describe('The text that identifies the supplier or the purpose.'),
                kategorie: z.string().describe('The EÜR category the booking is booked into.'),
                ausnahmen: z.array(z.string()).optional().describe('The transaction ids the rule must leave alone.'),
            }),
        )
        .describe('The whole rule list. Rules you leave out are gone.'),
});

/** The document rule list. */
export const saveDokumentRegelnInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    rules: z
        .array(
            z.object({
                muster: z.string().describe('The text that identifies the document.'),
                korrespondent: z.string().optional().describe('The sender to write on the document.'),
                dokumenttyp: z.string().optional().describe('The document type.'),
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
                        .describe("How the person is named in the greeting, e.g. 'Silke' or 'Frau Muster'."),
                    firstName: z.string().nullable().optional().describe("The person's first name."),
                    formality: z
                        .enum(['du', 'sie'])
                        .nullable()
                        .optional()
                        .describe(
                            "How the person is addressed: 'du' or 'sie'. Null takes the form of the recurring invoice.",
                        ),
                })
                .optional()
                .describe('The person at the contact.'),
            notes: z.string().nullable().optional().describe('A free-text note.'),
            mailTemplateId: z.string().nullable().optional().describe('The letter template to use.'),
        })
        .describe('The data of the thing to write.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** The project of a booking. */
export const assignProjectInput = z.object({
    transactionIds: z.array(z.string()).describe('The bookings to assign. All of them change together, or none does.'),
    projectId: z
        .string()
        .nullable()
        .describe('The project the bookings belong to. Null means "no project" and wins over a rule.'),
    partNumber: z
        .number()
        .optional()
        .describe('Which part of a split booking to change. The whole booking by default.'),
    decidedBy: z.string().optional().describe('Who decided — a person id, "cli", "mcp" or a model id.'),
});

/** The project's rule. */
export const projectRuleInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    pattern: z.string().min(1).describe('The text that identifies the bookings of the project.'),
    projectId: z.string().min(1).describe('The project the matching bookings belong to.'),
    exceptions: z.array(z.string()).optional().describe('The transaction ids the rule must leave alone.'),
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
                        .describe("How the person is named in the greeting, e.g. 'Silke' or 'Frau Muster'."),
                    firstName: z.string().nullable().optional().describe("The person's first name."),
                    formality: z
                        .enum(['du', 'sie'])
                        .nullable()
                        .optional()
                        .describe(
                            "How the person is addressed: 'du' or 'sie'. Null takes the form of the recurring invoice.",
                        ),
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
    hourlyRate: z.number().positive().describe('The net hourly rate in EUR, e.g. 85 or 85.5.'),
    vatRate: z.number().min(0).max(1).describe('The VAT rate as a fraction, e.g. 0.19.'),
    roundToMinutes: z
        .number()
        .optional()
        .describe("Round each project's total up to a multiple of this many minutes. Default: exact."),
    issueDate: z.string().optional().describe("The invoice's date, as an ISO date."),
    dueDate: z.string().optional().describe("The invoice's due date, as an ISO date."),
});

const INSTANT = 'An ISO date-time; without a time zone it is local time, e.g. "2026-08-12 14:00".';
const TIME_PROJECT = z
    .string()
    .min(1)
    .describe('The project the work belongs to: its id or its name, or a free label when there is no such project.');
const TIME_PROJECT_ID = z
    .string()
    .nullable()
    .optional()
    .describe('The manifest project. Omit to find it by `project`; null keeps a free label.');

/** One time entry. Its invoice is not a field: finalizing the invoice bills the entry. */
const timeEntryFields = z.object({
    id: z.string().min(1).optional().describe('The id of the new entry. Omit to have one made.'),
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    contactId: z.string().nullable().optional().describe('The contact the thing belongs to.'),
    project: TIME_PROJECT,
    projectId: TIME_PROJECT_ID,
    description: z.string().nullable().optional().describe('What was done.'),
    startedAt: z.string().describe(`When the work started. ${INSTANT}`),
    endedAt: z.string().nullable().optional().describe(`When the work ended. ${INSTANT}`),
    durationSeconds: z
        .number()
        .nullable()
        .optional()
        .describe('The worked seconds. Default: the time between start and end.'),
    billable: z.boolean().optional().describe('True when the entry may be billed.'),
    source: z
        .enum(['manual', 'import', 'reconstructed'])
        .optional()
        .describe('How the time was recorded: "reconstructed" marks an estimate, not a measurement. Default: manual.'),
    externalId: z.string().nullable().optional().describe('The id the source system gave the entry.'),
    note: z.string().nullable().optional().describe('A free-text note.'),
});

/** The start of the timer. */
export const startTrackingInput = z.object({
    id: z.string().min(1).optional().describe('The id of the new entry. Omit to have one made.'),
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    project: TIME_PROJECT,
    projectId: TIME_PROJECT_ID,
    description: z.string().nullable().optional().describe('What was done.'),
    contactId: z.string().nullable().optional().describe('The contact the thing belongs to.'),
    startedAt: z.string().optional().describe(`When the work started. ${INSTANT} Default: now.`),
    billable: z.boolean().optional().describe('True when the entry may be billed.'),
});

/** The stop of the timer. */
export const stopTrackingInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    id: z.string().optional().describe('The id of the thing to change.'),
    endedAt: z.string().optional().describe(`When the work ended. ${INSTANT} Default: now.`),
});

/** One new time entry. */
export const addTimeEntryInput = timeEntryFields;

/** One time entry's patch: every field but the id may be left out. */
export const updateTimeEntryInput = timeEntryFields.extend({
    id: z.string().min(1).describe('The id of the time entry to update.'),
    entityId: entityIdSchema.optional().describe('The entity (workspace) the entry belongs to. Omit to keep it.'),
    project: z
        .string()
        .min(1)
        .optional()
        .describe('The project the work belongs to: its id, its name or a free label. Omit to keep it.'),
    startedAt: z.string().optional().describe(`When the work started. ${INSTANT} Omit to keep it.`),
});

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
                        .enum(['autonomous', 'confirm-writes', 'read-only', 'full'])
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
    jahr: z
        .number()
        .int()
        .optional()
        .describe("Only for 'est': patch the entry of this year instead of the section. A missing year is added."),
    patch: z.record(z.string(), z.unknown()).describe('The fields to change. Fields you leave out are preserved.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** One asset for the Anlageverzeichnis; the manifest's own schema checks its fields when it is written. */
export const anlagegutInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    item: z.record(z.string(), z.unknown()).describe('The asset: designation, purchase date and cost, useful life.'),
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
            type: z.enum(['qonto', 'self']).optional().describe('Which provider to use. Omit to keep the stored one.'),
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

/** One contact (customer, supplier or correspondent) of the entity. */
export const saveContactInput = z.object({
    id: z.string().min(1).optional().describe('Update this existing contact. Omit to create a new one.'),
    entityId: entityIdSchema.describe('The entity (workspace) the contact belongs to, by its id in the manifest.'),
    kind: z.enum(['company', 'individual', 'freelancer', 'organization']).optional().describe('Default: company.'),
    name: z.string().nullable().optional().describe('Company or display name.'),
    firstName: z.string().nullable().optional().describe('First name of a person.'),
    lastName: z.string().nullable().optional().describe('Last name of a person.'),
    email: z.string().nullable().optional().describe('The e-mail address.'),
    vatNumber: z.string().nullable().optional().describe('The VAT ID (USt-IdNr.).'),
    taxId: z.string().nullable().optional().describe('The tax ID or tax number.'),
    iban: z.string().nullable().optional().describe('The IBAN.'),
    currency: z.string().optional().describe('Default: EUR.'),
    locale: z.string().optional().describe('Default: de.'),
    address: z.string().nullable().optional().describe('The street address.'),
    zip: z.string().nullable().optional().describe('The postal code.'),
    city: z.string().nullable().optional().describe('The city.'),
    countryCode: z.string().nullable().optional().describe('The country code, for example DE.'),
    isCustomer: z.boolean().optional().describe('The contact is a customer.'),
    isSupplier: z.boolean().optional().describe('The contact is a supplier.'),
    notes: z
        .string()
        .nullable()
        .optional()
        .describe('Free text, for example the role or the point-of-contact context.'),
});

/** The removal of one contact. */
export const removeContactInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    id: z.string().min(1).describe('The id of the contact to remove.'),
});

/** The import of contacts from the entity's connected back-ends. */
export const importContactsInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
});

/** One outgoing invoice (the invoice the entity bills with). */
export const invoiceRefInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    id: z.string().min(1).describe('The id of the invoice to change.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** The marking of an outgoing invoice as paid. */
export const markInvoicePaidInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    id: z.string().min(1).describe('The id of the invoice to mark as paid.'),
    txId: z.string().min(1).optional().describe('The transaction the settling payment belongs to.'),
    paidAt: z.string().min(1).optional().describe('When the invoice was paid (ISO date).'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** The cancellation of an outgoing invoice (a storno counter-invoice). */
export const cancelInvoiceInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    id: z.string().min(1).describe('The id of the invoice to cancel.'),
    reason: z.string().optional().describe('Why the invoice is cancelled.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** The assignment of an invoice to a project (or the taking of it back). */
export const invoiceProjectInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    invoiceId: z.string().min(1).describe('The id of the invoice to assign.'),
    projectId: z.string().min(1).describe('The id of the project to assign it to.'),
    decidedBy: z.string().nullable().optional().describe('Who took the decision.'),
});

/** The taking back of an invoice\'s project assignment. */
export const clearInvoiceProjectInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    invoiceId: z.string().min(1).describe('The id of the invoice to unassign.'),
    decidedBy: z.string().nullable().optional().describe('Who took the decision.'),
});

/** The recurring schedule (a template that creates invoices). */
export const scheduleInput = z.object({
    schedule: z
        .record(z.string(), z.unknown())
        .describe('The schedule itself: the template of the invoice and the interval it repeats in.'),
});

/** The draft creation from a recurring schedule. */
export const createRecurringDraftInput = z.object({
    id: z.string().min(1).describe('The id of the recurring schedule to draft an invoice from.'),
    today: z.string().min(1).optional().describe('The day the invoice is dated, as an ISO date.'),
    dryRun: z.boolean().optional().describe('Only prepare the invoice without creating it.'),
    advance: z
        .boolean()
        .optional()
        .describe('Advance the schedule after the draft (roll the period forward). Default true.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** A patch to the user's own settings (the machine, not the entity). */
export const userSettingsInput = z.object({
    patch: z
        .record(z.string(), z.unknown())
        .describe('The fields to change. A null deletes the field, an object merges into it.'),
});

/** The import of the official BMF exchange rates. */
export const bmfRatesInput = z.object({
    year: z
        .number()
        .int()
        .optional()
        .describe('The year to fetch the rates for, as a four-digit number. Required unless `csv` is given.'),
    csv: z
        .instanceof(Uint8Array)
        .optional()
        .describe(
            "The BMF's yearly CSV, saved by hand. Use it when the website refuses the download; the file names its own year.",
        ),
    dryRun: z.boolean().optional().describe('Only report what the CSV holds; write nothing.'),
});

/** The import of an uploaded bank export file. */
export const accountImportInput = z.object({
    format: z
        .enum(IMPORT_FORMATS)
        .describe(
            'camt = CAMT.052/053 XML of any bank, paypal = PayPal activity report (CSV), qonto-xls = Qonto full export (adds the card merchants to imported CAMT rows), amazon = Amazon orders (CSV, adds the articles to imported card charges).',
        ),
    path: z
        .string()
        .min(1)
        .optional()
        .describe(
            'The file on this machine. For camt also a folder: its XML files are one account, each sub-folder with XML files is another. Instead of filename and bytesBase64.',
        ),
    filename: z.string().min(1).optional().describe("The file's name, with its extension. Goes with bytesBase64."),
    bytesBase64: z.string().min(1).optional().describe("The file's content, base64-encoded."),
    full: z
        .boolean()
        .optional()
        .describe(
            'Take over the whole file. Without it, an account that already has transactions only gets the ones older than those, so nothing is booked twice.',
        ),
});

/** The connection of a Qonto account. */
export const connectQontoInput = z.object({
    login: z.string().min(1).describe('The Qonto login (the email of the API user).'),
    secretKey: z.string().min(1).describe('The Qonto secret key of the API user.'),
    env: z.enum(['production', 'staging']).optional().describe('The Qonto environment. Default production.'),
    bankAccountId: z.string().optional().describe('The Qonto bank account the transactions are taken from.'),
});

/** The connection of a FinTS account. */
export const connectFintsInput = z.object({
    name: z.string().min(1).describe('The name of the FinTS account, as the manifest names it.'),
    url: z.string().min(1).describe('The FinTS server URL.'),
    blz: z.string().min(1).describe('The bank code (BLZ) of the account.'),
    userId: z.string().min(1).describe('The FinTS user id (the login of the banking software).'),
    productId: z.string().min(1).describe('The FinTS product id (the banking software).'),
    productVersion: z.string().optional().describe('The FinTS product version. Default 1.0.'),
    pin: z.string().min(1).describe('The FinTS PIN. Stored in the local .env file, never in the manifest.'),
});

/** The setup of a new entity (the assistant's setup flow). */
export const entitySetupInput = z.object({
    draft: z
        .object({
            name: z.string().min(1).describe('The display name.'),
            id: z.string().min(1).optional().describe('The short id. Default: derived from the name.'),
            kind: z
                .enum(['einzelunternehmen', 'gbr', 'privat'])
                .default('einzelunternehmen')
                .describe('A business or the private household.'),
            taxNumber: z.string().default('').describe('The tax number (Steuernummer).'),
            kleinunternehmer: z.boolean().optional().describe('Business only: §19 UStG applies.'),
            ustCadence: z
                .enum(['month', 'quarter', 'none'])
                .optional()
                .describe('Business only: how often the USt-Voranmeldung is due. "none": released from it.'),
            dauerfrist: z.boolean().optional().describe('Business only: a granted Dauerfristverlängerung.'),
            veranlagung: z.enum(['einzel', 'splitting']).optional().describe('Private only: how the ESt is assessed.'),
            accounts: z.array(z.string()).default([]).describe('The account keys to route to the entity.'),
            dms: z.enum(['builtin', 'paperless']).default('builtin').describe('Where the documents live.'),
            paperlessUrl: z.string().default('').describe('The address of the Paperless instance.'),
            paperlessToken: z.string().default('').describe('The Paperless token. Blank takes the one of `dmsFrom`.'),
            dmsFrom: z.string().optional().describe('The entity whose Paperless setup is taken over.'),
            country: z.string().optional().describe('The ISO country code. Default: DE.'),
            taxModule: z
                .enum(['de', 'none'])
                .optional()
                .describe('The tax features. Default: the ones of the country.'),
        })
        .describe('The new entity.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** The decision about one approval request of the assistant. */
export const decideApprovalInput = z.object({
    id: z.string().min(1).describe('The id of the approval request to decide.'),
    decision: z.enum(['approved', 'rejected']).describe('The decision: approved or rejected.'),
});

/** The privacy acknowledgement. */
export const acknowledgePrivacyInput = z.object({
    version: z
        .string()
        .min(1)
        .optional()
        .describe('The version of the notice the person read, as `showOnly` returns it. Needed to confirm.'),
    now: z
        .string()
        .min(1)
        .optional()
        .describe('When the person confirmed, as an ISO timestamp. Omit for the current time.'),
    showOnly: z
        .boolean()
        .optional()
        .describe('Show the notice and the confirmation on file, but record no new confirmation.'),
});

/** The year an entity's data belongs to. */
export const yearSchema = z.number().int().describe('The year, as a four-digit number.');

/** One finding of the „Vor der Abgabe klären" list. */
export const hintInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) the finding belongs to.'),
    year: yearSchema,
    key: z.string().min(1).describe('The key of the finding, as the hint list names it.'),
    today: z.string().min(1).optional().describe('The day the finding was checked, as YYYY-MM-DD. Omit for today.'),
});

/** One booking whose classification is confirmed. */
export const confirmClassificationInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) the booking belongs to.'),
    year: yearSchema,
    transactionId: txIdSchema.describe('The id of the booking to confirm.'),
    decidedBy: z.string().optional().describe('Who confirmed it — a person id, "cli", "mcp" or a model id.'),
});

/** One booking whose refund link is taken back. */
export const resolveRefundInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) the booking belongs to.'),
    transactionId: txIdSchema.describe('The id of the refund booking to unlink from its original.'),
});

/** One booking whose split is taken back. */
export const splitBookingInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) the booking belongs to.'),
    year: yearSchema,
    transactionId: txIdSchema.describe('The id of the split booking to undo.'),
    despiteFiling: z
        .boolean()
        .optional()
        .describe('Undo the split even when the filing period is closed. Off by default.'),
    decidedBy: z.string().optional().describe('Who undid it — a person id, "cli", "mcp" or a model id.'),
});

/** One reminder stage of an open claim. */
export const reminderStageInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) the claim belongs to.'),
    invoiceId: z.string().min(1).describe('The id of the invoice the reminder is about.'),
    stage: z.number().int().min(1).max(3).describe('The reminder stage: 1, 2 or 3.'),
    today: z.string().min(1).optional().describe('The day the reminder was sent, as YYYY-MM-DD.'),
});

/** The draft of one reminder stage. */
export const draftReminderInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) the claim belongs to.'),
    invoiceId: z.string().min(1).describe('The id of the invoice the reminder is about.'),
    stage: z
        .number()
        .int()
        .min(1)
        .max(3)
        .optional()
        .describe('The reminder stage: 1, 2 or 3. The next one by default.'),
    today: z.string().min(1).optional().describe('The day the draft is made for, as YYYY-MM-DD.'),
});

/** The bookings of one project assignment. */
export const unassignProjectInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) the bookings belong to.'),
    year: yearSchema,
    transactionIds: z.array(z.string()).describe('The bookings to take the project away from.'),
    partNumber: z
        .number()
        .optional()
        .describe('Which part of a split booking to change. The whole booking by default.'),
    decidedBy: z
        .string()
        .optional()
        .describe('Who took the assignment away — a person id, "cli", "mcp" or a model id.'),
});

/** One booking whose split is written or taken back. */
export const splitInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) the booking belongs to.'),
    year: yearSchema,
    transactionId: txIdSchema.describe('The id of the split booking.'),
    parts: z
        .array(
            z.object({
                category: z.string().min(1).describe('The category the part books into.'),
                betrag: z
                    .number()
                    .optional()
                    .describe(
                        'The part’s own gross amount, in EUR and positive. Omit it for the part that takes what is left.',
                    ),
                vatRate: z.number().optional().describe('The VAT rate of the part, as a fraction (0.19).'),
                rest: z.boolean().optional().describe('Mark the part that takes what is left. At most one.'),
                note: z.string().optional().describe('The part’s own note.'),
            }),
        )
        .optional()
        .describe('The parts of the split. Omit to take the split back.'),
    bewirtung: z
        .boolean()
        .optional()
        .describe(
            'Take the Bewirtung preset instead of `parts`: 70 % “4654 Bewirtungskosten”, the rest “4654 Nicht abziehbare Bewirtungskosten”, the receipt’s VAT rate, the input VAT fully deductible.',
        ),
    vatRate: z
        .number()
        .optional()
        .describe('The VAT rate of the Bewirtung preset, as a fraction (0.19). The receipt’s own rate by default.'),
    despiteFiling: z
        .boolean()
        .optional()
        .describe('Write the split even when the filing period is closed. Off by default.'),
    decidedBy: z.string().optional().describe('Who decided — a person id, "cli", "mcp" or a model id.'),
});

/** The bookings of one project assignment, with the rule that may come with it. */
export const assignProjectFullInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) the bookings belong to.'),
    year: yearSchema,
    transactionIds: z.array(z.string()).describe('The bookings to assign.'),
    projectId: z
        .string()
        .nullable()
        .describe('The project the bookings belong to. Null means "no project" and wins over a rule.'),
    partNumber: z
        .number()
        .optional()
        .describe('Which part of a split booking to change. The whole booking by default.'),
    decidedBy: z.string().optional().describe('Who decided — a person id, "cli", "mcp" or a model id.'),
    rule: z
        .object({
            pattern: z.string().min(1).describe('The pattern that identifies the bookings of the project.'),
            exceptions: z.array(z.string()).optional().describe('The transaction ids the rule must leave alone.'),
        })
        .optional()
        .describe('A rule to remember along with the assignment, so later bookings follow it.'),
});

/** The ERiC home folder of an entity. */
export const ericHomeInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) the setting belongs to.'),
    ericHome: z.string().describe('The folder the ERiC runtime uses. A blank value clears it.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** The ELSTER certificate file of an entity. */
export const keystorePathInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) the setting belongs to.'),
    keystorePath: z.string().describe('The path of the ELSTER certificate. A blank value clears it. Never a PIN.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** The submitter identity of an entity. */
export const elsterSubmitterInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) the setting belongs to.'),
    herstellerId: z.string().optional().describe('The id of the submitting software. A blank value clears it.'),
    datenlieferant: z.string().optional().describe('The id of the data provider. A blank value clears it.'),
    path: manifestPathSchema.describe("The manifest file to write to. Omit for the app's own manifest."),
});

/** The claim of the support prompt for one tax year. */
export const supportPromptInput = z.object({
    year: z.number().int().describe('The tax year the prompt is about.'),
    allowed: z
        .boolean()
        .optional()
        .describe('Whether the channel allows the prompt at all. Default: the configured channel does.'),
});

/** One send attempt of an invoice mail, as the history stores it. */
export const invoiceMailAttemptInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) the invoice belongs to.'),
    invoiceId: z.string().describe('The invoice the attempt belongs to.'),
    invoiceNumber: z.string().nullable().describe('The invoice number, when it has one.'),
    at: z.string().describe('When the attempt happened (ISO timestamp).'),
    from: z.string().describe('The sender address.'),
    to: z.array(z.string()).describe('The recipients.'),
    subject: z.string().describe('The subject line.'),
    messageId: z.string().nullable().describe('The id the mail server gave the message.'),
    result: z.enum(['sent', 'failed']).describe('Whether the mail went out.'),
    error: z.string().nullable().describe('The failure message, when the attempt failed.'),
});

/** The note a successful send writes onto the invoice. */
export const invoiceSentLogInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) the invoice belongs to.'),
    invoiceId: z.string().describe('The invoice the note belongs to.'),
    invoiceNumber: z.string().nullable().describe('The invoice number, when it has one.'),
    sentAt: z.string().describe('When the mail went out (ISO timestamp).'),
    sentTo: z.array(z.string()).describe('The recipients the mail went to.'),
    messageId: z.string().describe('The id the mail server gave the message.'),
});

// ── The zvE (the tax assessment) ────────────────────────────────────────────────────────────────

/** The zvE to record, read off a Bescheid. */
export const recordZvEInput = z.object({
    jahr: z.number().int().describe('The tax year the Bescheid is for.'),
    betrag: z
        .number()
        .describe('The zu versteuerndes Einkommen the Bescheid states, in EUR: the taxable INCOME, not the tax.'),
    entityId: entityIdSchema
        .optional()
        .describe('The entity (workspace) the year belongs to. Omit for the app’s own entity.'),
    belegId: z.string().nullable().optional().describe('The DMS reference of the Bescheid, e.g. "paperless:2900".'),
    notiz: z.string().nullable().optional().describe('A note about the Bescheid.'),
});

/** The zvE year to take back. */
export const removeZvEInput = z.object({
    jahr: z.number().int().describe('The tax year whose recorded zvE is to be removed.'),
    entityId: entityIdSchema
        .optional()
        .describe('The entity (workspace) the year belongs to. Omit for the app’s own entity.'),
});

/** The Bescheid to propose a zvE from. */
export const suggestZvEInput = z.object({
    belegId: z.string().min(1).describe('The DMS reference of the Bescheid to read, e.g. "paperless:2900".'),
});

// ── The recurring invoices ─────────────────────────────────────────────────────────────────────

/** Which recurring schedules to report on. */
export const recurringDashboardInput = z.object({
    entityId: entityIdSchema.optional().describe('Restrict to one entity (workspace). Omit to span every entity.'),
    today: z.string().min(1).optional().describe('The reference day, as an ISO date. Default: today.'),
    leadDays: z
        .number()
        .int()
        .optional()
        .describe('How many days ahead a schedule counts as due. Default: the configured window.'),
    actionableOnly: z
        .boolean()
        .optional()
        .describe('Only the schedules that are overdue or due soon, instead of all of them.'),
    path: manifestPathSchema.describe("The manifest to read the schedules from. Omit for the app's own manifest."),
});

/** The schedule whose invoice mail is to be sent. */
export const recurringEmailInput = z.object({
    id: z.string().min(1).describe('The id of the recurring schedule whose last invoice the mail carries.'),
    templateId: z.string().min(1).optional().describe('The id of a mail template of the entity.'),
});

/** The send of that mail: what the preview answered, repeated. */
export const sendRecurringEmailInput = recurringEmailInput.extend({
    to: z.string().min(1).describe('The recipient, as the preview names it. Another address is refused.'),
    digest: z.string().min(1).describe('The digest of the preview. A mail that changed since is refused.'),
});

// ── The import batches ─────────────────────────────────────────────────────────────────────────

/** The project a recurring schedule belongs to. */
export const scheduleProjectInput = z.object({
    entityId: entityIdSchema.describe('The entity (workspace) this write belongs to, by its id in the manifest.'),
    id: z.string().min(1).describe('The id of the recurring schedule.'),
    projectId: z
        .string()
        .min(1)
        .nullable()
        .describe('The project of the same customer to attach the schedule to; null detaches it.'),
    dryRun: z.boolean().optional().describe('Only check the assignment; write nothing.'),
});

/** The import batch to take back. */
export const undoImportInput = z.object({
    batchId: z.string().min(1).describe('The id of the import batch to take back, as listed by list_import_batches.'),
});

// ── The backups ─────────────────────────────────────────────────────────────────────────────────

/** Which backups to report on. */
export const listBackupsInput = z.object({
    root: z.string().min(1).optional().describe('The folder to look in. Omit for the configured backup folder.'),
});

/** The backup to write. */
export const createBackupInput = z.object({
    reason: z.string().min(1).optional().describe('Why the backup is written, e.g. "before-migration".'),
    root: z.string().min(1).optional().describe('The folder to write to. Omit for the configured one.'),
    keep: z
        .number()
        .int()
        .positive()
        .optional()
        .describe('Keep only the newest N backups in the folder. Omit for the configured number.'),
    encrypt: z.boolean().optional().describe('Refuse to write an unencrypted backup when no archive key is set up.'),
});

/** The backup archive to restore. */
export const restoreBackupInput = z.object({
    file: z.string().min(1).describe('The backup archive to restore, by its path.'),
    /**
     * The archive keys the archive may be opened with.
     *
     * Optional since the keys can also come from an identity FILE or from the keyring
     * (`identityFile`, `keyring`). Without any of the three the restore refuses — the keys are
     * never invented.
     */
    identities: z
        .array(z.string())
        .optional()
        .describe(
            'The archive keys (identities) the archive may be opened with. Omit to read them from a file or the keyring.',
        ),
    identityFile: z
        .string()
        .optional()
        .describe('The identity file to read the archive keys from (plain or passphrase-protected).'),
    keyring: z.boolean().optional().describe('Also take the archive keys from the OS keyring.'),
    passphrase: z
        .string()
        .optional()
        .describe('The passphrase of an encrypted identity file, when the key is protected.'),
    dataDir: z
        .string()
        .optional()
        .describe('Where to restore into. Must be empty. Omit for the folder of the manifest.'),
});

/** A Qonto customer — matched by name, or created. Shared by the two Qonto invoice actions. */
export const qontoClientSchema = z.strictObject({
    kind: z.enum(['company', 'individual', 'freelancer']).optional().describe('Customer kind (default: company)'),
    name: z.string().optional().describe('Company name (or use first_name + last_name)'),
    first_name: z.string().optional(),
    last_name: z.string().optional(),
    email: z.string().optional(),
    currency: z.string().optional().describe('Customer currency (e.g. EUR)'),
    locale: z.string().optional().describe('Customer locale (e.g. de)'),
    vat_number: z.string().optional().describe('VAT id of the customer'),
    tax_identification_number: z.string().optional().describe('Tax number of the customer'),
    billing_address: z
        .looseObject({
            street_address: z.string().optional(),
            city: z.string().optional(),
            zip_code: z.string().optional(),
            country_code: z.string().optional().describe('Two letters, e.g. DE'),
        })
        .optional()
        .describe('Billing address; Qonto needs it for a new customer'),
});

/** The content of a Qonto invoice. Shared by the two Qonto invoice actions. */
export const qontoInvoiceSpecSchema = z.strictObject({
    issue_date: z.string().describe('Issue date (YYYY-MM-DD)'),
    due_date: z.string().optional().describe('Due date (YYYY-MM-DD); else issue_date + payment_terms_days'),
    payment_terms_days: z.number().int().positive().optional().describe('Payment term in days (default 15)'),
    currency: z.string().optional().describe('Invoice currency (default EUR)'),
    iban: z.string().optional().describe('Own IBAN the customer pays to (default from entity/env)'),
    status: z
        .literal('draft', { error: 'Only "draft": an invoice is issued with finalize_qonto_invoice.' })
        .optional()
        .describe('Always "draft"; finalize_qonto_invoice issues the invoice after the person approved it'),
    number: z.string().optional().describe('Explicit number (only if auto-numbering is off)'),
    header: z.string().optional(),
    footer: z.string().optional(),
    terms_and_conditions: z.string().optional(),
    performance_start_date: z.string().optional().describe('Leistungszeitraum start (YYYY-MM-DD)'),
    performance_end_date: z.string().optional().describe('Leistungszeitraum end (YYYY-MM-DD)'),
    items: z
        .array(
            z.object({
                title: z.string().describe('Line-item title (Qonto: ≤ 40 chars)'),
                description: z.string().optional(),
                quantity: z.union([z.string(), z.number()]).describe('Quantity, e.g. 3 or "0.5"'),
                unit: z.string().optional().describe('Unit, e.g. "Std"'),
                unit_price: z.union([z.string(), z.number()]).describe('Net unit price, e.g. 100 or "100.00"'),
                vat_rate: z.union([z.string(), z.number()]).describe('VAT: percent (19) or decimal ("0.19")'),
            }),
        )
        .min(1)
        .describe('At least one line item'),
});
