/**
 * The catalog of the core write actions (ADR 0006 step 1d, point 18).
 *
 * The MCP server registers its own actions, named after its tools. The desktop has no tools — it
 * has BUTTONS. So this catalog is the other half of the layer: a **frontend-independent** list of
 * the core writes, each one named, versioned and described by a zod schema, so that every frontend
 * (desktop today, CLI and the web later) writes through the SAME names.
 *
 * The names are **canonical snake_case**, derived from the core function they wrap:
 * `updateEntity` → `update_entity`, `rememberRule` → `remember_rule`. Canonical, not arbitrary:
 * two frontends that write the same thing must spell it the same way, or the journal says two
 * things where there is one.
 *
 * ## What an entry says
 *
 *   - `name` — the canonical name; the command's `action`.
 *   - `schemaVersion` — the version of the input schema. `1` for everything here: the schema
 *     changes when the INPUT changes meaning, and a new action starts at `1`.
 *   - `input` — a **zod object** of the core function's arguments as named camelCase fields
 *     (never positional — see `schemas.ts`).
 *   - `effects` — `local` or `external`, by one rule, which the MCP command layer reads from here:
 *     `external` when the action can reach the network (Paperless, Qonto, FinTS, ERiC/ELSTER,
 *     mail, an LLM) or spawn a process; `local` when it writes only the SQLite ledger or a local
 *     file. **When in doubt: `external`** — a mislabelled `local` action holds the ledger's write
 *     lock across a network call, while a mislabelled `external` one only loses the atomicity of
 *     its journal row.
 *
 * ## What the catalog is NOT
 *
 * It is NOT the core's business logic: every entry is a thin wrapper around one core action, and
 * the action stays where it is. And it is NOT a place where the core calls back into the command
 * layer — that would be nesting (an action that runs a command runs a command inside a command).
 * A test scans the core for that.
 */

import { z } from 'zod';

import type { DmsProvider } from '@steuererklaerung/dms';

import { decidedByOf } from '../decided-by.ts';
import { OWN_INVOICE, ownInvoicing, stampStart, stampStop, TIME_ENTRY } from './offline.ts';
import { assignAccount, removeEntity, updateEntity } from '../../actions/entities.ts';
import { removeConnection } from '../../actions/accounts.ts';
import { addProject, removeProject, setScheduleProject, updateProject } from '../../actions/projects.ts';
import { entscheideProjekt, entferneProjektRegel, merkeProjektRegel } from '../../actions/projekt-zuordnung.ts';
import { createInvoiceFromTime } from '../../actions/time-invoice.ts';
import {
    addTimeEntry,
    assignTimeProject,
    removeTimeEntry,
    resolveTimeProject,
    startTracking,
    stopTracking,
    updateTimeEntry,
} from '../../actions/time.ts';
import { belegeAusMailAbrufenFuer } from '../../actions/mail-eingang.ts';
import { gioMailConnector } from '../../clients/imap/index.ts';
import { upsertKind, removeKind } from '../../actions/est-kinder.ts';
import { rememberRule } from '../../actions/classification-rules.ts';
import { saveAufwandRegeln, saveNeedleList } from '../../actions/classification-rules.ts';
import {
    rememberDokumentRegelFromDocument,
    saveDokumentRegeln,
    nimmDokumentRegelZurueck,
} from '../../actions/dokumentregeln.ts';
import { recordFilingEvent, removeFilingEvent, updateFilingEvent } from '../../actions/filing-events.ts';
import { attachFilingDocument, detachFilingDocument, recordFiling, removeFiling } from '../../actions/filings.ts';
import { deleteReceipt } from '../../actions/receipt-delete.ts';
import { reconcileDocumentToStore } from '../../actions/reconcile-store.ts';
import { recordClassificationDecision, removeClassificationDecision } from '../../actions/classifications.ts';
import { confirmBelegDecision, undoBelegConfirmation } from '../../actions/beleg-review.ts';
import { autoLinkOffeneBelege } from '../../actions/auto-link-belege.ts';
import { linkDocumentToTransaction, unlinkDocumentFromTransaction } from '../../actions/link-candidates.ts';
import { applyProposal } from '../../actions/elster/est-intake-topics.ts';
import { storeReceipt, updateReceiptMetadata } from '../../actions/documents.ts';
import {
    createRecurringInvoiceDraft,
    reconcileRecurringInvoices,
    recurringDashboard,
    recurringEmail,
} from '../../actions/recurring-invoices.ts';
import { sendRecurringInvoiceMail } from '../../actions/recurring-invoice-mail.ts';
import { recordZvE, removeZvE, suggestZvEFromDocument } from '../../actions/zve.ts';
import { listImports, undoImportBatch } from '../../actions/imports.ts';
import { configuredBackupRoot, listBackups } from '../../actions/backup.ts';
import { restoreEncryptedBackup, runConfiguredBackup } from '../../actions/backup-encrypted.ts';
import { loadIdentities } from '../../archive/key.ts';
import { classifyDocuments } from '../../actions/paperless/classify-documents.ts';
import { reviewMetadata } from '../../actions/paperless/review-metadata.ts';
import {
    archiveContractOrThrow,
    decideContractTransaction,
    linkContractDocument,
    saveContractRecord,
} from '../../actions/contracts.ts';
import { createFilingSnapshot } from '../../actions/elster/snapshots.ts';
import { signOffFiling } from '../../actions/elster/signoffs.ts';
import { submitFiling } from '../../actions/elster/submit.ts';
import { importContacts, removeContact, saveContact } from '../../actions/contacts.ts';
import {
    cancelOutgoingInvoice,
    deleteOutgoingInvoiceDraft,
    finalizeOutgoingInvoice,
    markOutgoingInvoicePaid,
} from '../../actions/outgoing-invoices.ts';
import { assignInvoiceProject } from '../../actions/invoices/project-assignment.ts';
import { saveSchedule } from '../../actions/recurring-schedules.ts';
import {
    acknowledgePrivacy,
    PRIVACY_NOTICE_VERSION,
    logFileNoticeText,
    privacyNoticeText,
    readPrivacyAck,
} from '../../actions/elster/privacy-ack.ts';
import { getEricStatus } from '../../actions/elster/eric-status.ts';
import { ericWarningText } from '../../actions/elster/eric-warnings.ts';
import { ericWarningsForSend } from '../../actions/elster/submission-overview.ts';
import { resolveElsterPin } from '../../elster/pin.ts';
import { fmt } from '../../lib/i18n.ts';
import { decideApprovalRequest } from '../../actions/assistant/approvals.ts';
import { applyEntitySetup } from '../../actions/entity-setup.ts';
import { connectFints, connectQonto, importFromPath, runImport } from '../../actions/accounts.ts';
import { importBmfRates } from '../../config/bmf-import.ts';
import { patchUserSettings } from '../../config/user-settings.ts';
import { loadRecurringInvoices, saveRecurringInvoices } from '../../config/accessors.ts';
import { applySentLog, type SentLog } from '../../actions/send-invoice-email.ts';
import { recordInvoiceMail } from '@steuererklaerung/store';
import { withLedger } from '../../actions/ledger-scope.ts';
import { lockLedgerPeriod } from '../../actions/ledger.ts';
import { claimSupportPrompt } from '../../config/support-prompt.ts';
import { getManifestPath, loadPaperlessConfig } from '../../config/index.ts';
import { saveElsterSubmitter, saveEricHome, saveKeystorePath } from '../../config/accessors.ts';

import { getAction, registerAction, type ActionDefinition, type ActionEffects } from '../registry.ts';
import { defineCatalogAction, notOkRejection } from './group.ts';
import { resolveEntityDms } from '../../actions/link-candidates.ts';
import {
    appendAnlagegut,
    patchEntitySection,
    patchEstJahr,
    saveAppSettings,
    saveElsterBetrieb,
    saveElsterFlags,
    saveElsterTaxNumber,
    saveElsterUste,
    saveEntityCountry,
    saveEntityDms,
    saveEntityInvoicing,
    updateEstPerson,
    upsertEstJahr,
} from '../../config/accessors.ts';
import { resolveEntityElster, resolveEntityEst } from '../../config/index.ts';
import { paperlessTrashDocument } from '../../actions/paperless/write.ts';
import * as s from './schemas.ts';
import { listReadActions } from './reads.ts';
import { listReadActions2 } from './reads-2.ts';
import { listElsterFormActions } from './elster-form-actions.ts';
import { listGapActions3 } from './gap-actions-3.ts';
import { listGapActions3b } from './gap-actions-3b.ts';
import { listGapActions3c } from './gap-actions-3c.ts';
import { listGapActions4 } from './gap-actions-4.ts';
import { listPrefilledDataActions } from './prefilled-data.ts';
import { listTaxOfficeMessageActions } from './tax-office-messages.ts';
import { listDeviceActions } from './device-actions.ts';
import { listContactContractReadActions } from './reads-contacts-contracts.ts';
import { listFilingStoreReadActions } from './reads-filings-store.ts';
import { listPaperlessQontoActions } from './paperless-qonto-actions.ts';
import { listDmsDocumentActions } from './dms-document-actions.ts';
import { listInvoiceActions } from './invoice-actions.ts';
import { listElsterActions } from './elster-actions.ts';
import { listFilingActions } from './filing-actions.ts';
import { listEstIntakeActions } from './est-intake-actions.ts';
import { saveSplitFor } from '../../actions/elster/elster-views.ts';
import { confirmClassification } from '../../actions/classifications.ts';
import { removeErstattungLink } from '../../actions/erstattungen.ts';
import { markHinweisOk } from '../../actions/elster/hinweise.ts';
import { entwerfeMahnung, markiereMahnungVersandt } from '../../actions/forderungen.ts';
import { nimmProjektEntscheidungZurueck } from '../../actions/projekt-zuordnung.ts';
import { loadHinweise } from '../../presenters/hinweise.ts';
import { loadZuPruefen } from '../../presenters/zu-pruefen.ts';
import { hebeAufteilungAuf } from '../../presenters/aufteilung.ts';
import { weiseProjektZu } from '../../presenters/projekt.ts';
import { entityOfId, sessionOf } from './session.ts';

/**
 * The DMS provider for an entity, resolved the way the core resolves it.
 *
 * The catalog lives in `core`, so it may not reach into the desktop's session. It uses the core's
 * own resolution (`resolveEntityDms`) against the entity's configured DMS — the same provider the
 * desktop would hand over.
 */
function providerFor(entityId: string, path?: string): DmsProvider {
    return resolveEntityDms(entityId, path).provider;
}

/**
 * Every catalog action, by name.
 *
 * The map is the catalog: one entry per core write the desktop may perform. The test asserts the
 * names are unique (a Map makes that structural), that every entry has a zod input and an
 * `effects`, and that the names are canonical snake_case.
 */
export const CATALOG: Record<string, ActionDefinition> = {};

/** Register one action in the catalog. */
function define(name: string, action: ActionDefinition): void {
    if (name in CATALOG) throw new Error(`The catalog action ${name} is defined twice.`);
    CATALOG[name] = action;
}

// ── The manifest: the entities and their accounts ────────────────────────────────────────────────
// The manifest is a local file — no network, no process. `local`.

define(
    'update_entity',
    defineCatalogAction({
        name: 'update_entity',
        group: 'workspace',
        description:
            'Update an entity in the manifest (the workspace registry): its display name, its kind, its accounts. The id stays, because the bookings carry it. Merges — fields you leave out are preserved. Returns the updated entity.',
        schemaVersion: 1,
        input: s.updateEntityInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => updateEntity(input.id, input.patch, input.path ?? undefined),
    }),
);

define(
    'remove_entity',
    defineCatalogAction({
        name: 'remove_entity',
        group: 'workspace',
        description:
            "Remove an entity from the manifest entirely, including its accounts and its per-entity config. Irreversible: the entity's own files are not deleted.",
        schemaVersion: 1,
        input: z.object({
            id: z.string().min(1).describe('The entity (workspace) to remove, by its id in the manifest.'),
            path: s.manifestPathSchema,
        }),
        effects: 'local',
        onCopy: 'live',
        run: (input) => removeEntity(input.id, input.path ?? undefined),
    }),
);

define(
    'assign_account',
    defineCatalogAction({
        name: 'assign_account',
        group: 'workspace',
        description:
            "Assign a bank account (by its key) to an entity, so the account's transactions belong to that entity. An account already assigned elsewhere is moved.",
        schemaVersion: 1,
        input: s.assignAccountInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => assignAccount(input.key, input.entityId, input.path ?? undefined),
    }),
);

// ── The accounts: the disconnection ─────────────────────────────────────────────────────────────
// The ledger and the local store files — no network. `local`.

define(
    'remove_connection',
    defineCatalogAction({
        name: 'remove_connection',
        group: 'workspace',
        description:
            "Remove a bank connection — the account's stored transactions and its sync state. The account itself stays in the manifest; only its data is dropped.",
        schemaVersion: 1,
        input: s.removeConnectionInput,
        effects: 'local',
        run: (input) => removeConnection(input.accountKey, input.mode),
    }),
);

// ── The receipts from mail ───────────────────────────────────────────────────────────────────────
// The mailbox is a network service: `external`.

define(
    'mail_fetch',
    defineCatalogAction({
        name: 'mail_fetch',
        group: 'documentWorkflow',
        description:
            "Fetch receipts from the entity's mailbox (IMAP) and file each attachment as a receipt in the entity's DMS. Read-only on the server: nothing is marked, moved or deleted. Each message is fetched once; identical files are stored once. With dryRun nothing is stored and no cursor moves. Returns counts and file names, never mail text.",
        schemaVersion: 1,
        input: s.mailFetchInput,
        effects: 'external',
        onCopy: 'live',
        run: (input) => belegeAusMailAbrufenFuer(input.entityId, gioMailConnector, { dryRun: input.dryRun === true }),
    }),
);

// ── The projects ────────────────────────────────────────────────────────────────────────────────
// The project list lives in the manifest — a local file. `local`.

define(
    'add_project',
    defineCatalogAction({
        name: 'add_project',
        group: 'projects',
        description:
            "Add a project to an entity's project list in the manifest. Returns the created project with its generated id.",
        schemaVersion: 1,
        input: s.projectInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => addProject(input.entityId, input.input as never, { path: input.path ?? undefined }),
    }),
);

define(
    'update_project',
    defineCatalogAction({
        name: 'update_project',
        group: 'projects',
        description:
            'Update one project of an entity by id. Merges — fields you leave out are preserved. Returns the updated project.',
        schemaVersion: 1,
        input: s.projectPatchInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) =>
            updateProject(input.entityId, input.id, input.patch as never, { path: input.path ?? undefined }),
    }),
);

define(
    'remove_project',
    defineCatalogAction({
        name: 'remove_project',
        group: 'projects',
        description:
            'Remove one project from an entity by id. Refuses while a recurring invoice still uses it. Time entries keep the project name.',
        schemaVersion: 1,
        input: s.removeProjectInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => removeProject(input.entityId, input.id, { path: input.path ?? undefined }),
    }),
);

define(
    'set_project_assignment',
    defineCatalogAction({
        name: 'set_project_assignment',
        group: 'elster',
        description:
            'Set the project of one or more bookings, without the checks a person would want: a booking that is no expense is written all the same. A null project id means "no project", which wins over a matching rule. All the bookings of one call change together, or none does. Returns the bookings that changed.',
        schemaVersion: 1,
        input: s.assignProjectInput,
        effects: 'local',
        onCopy: 'live',
        run: (input, context) =>
            entscheideProjekt(input.transactionIds, input.projectId, {
                teilNr: input.partNumber,
                decidedBy: decidedByOf(context, input.decidedBy),
            }),
    }),
);

define(
    'remember_project_rule',
    defineCatalogAction({
        name: 'remember_project_rule',
        group: 'projects',
        description:
            'Remember a project rule: a pattern on the booking text and the project its bookings belong to. Later bookings that match the pattern are assigned automatically. Returns the stored rule and whether it was new.',
        schemaVersion: 1,
        input: s.projectRuleInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) =>
            merkeProjektRegel(input.entityId, input.pattern, input.projectId, { ausnahmen: input.exceptions }),
    }),
);

define(
    'remove_project_rule',
    defineCatalogAction({
        name: 'remove_project_rule',
        group: 'projects',
        description:
            'Remove a project rule by its pattern (and the project, when the pattern is used for several). The decisions the person made on a booking stay untouched. Returns whether a rule was removed.',
        schemaVersion: 1,
        input: z.object({
            entityId: z.string().min(1).describe('The entity (workspace) the rule belongs to.'),
            pattern: z.string().min(1).describe('The pattern of the rule to remove.'),
            projectId: z
                .string()
                .optional()
                .describe('The project the rule points at, when the pattern is used for several.'),
        }),
        effects: 'local',
        onCopy: 'live',
        run: (input) => entferneProjektRegel(input.entityId, input.pattern, input.projectId),
    }),
);

/**
 * What an entry stores for the project the caller names: a known project brings its name, its id and
 * its customer. A caller that passes `projectId` (null included) has resolved it already.
 */
function timeTarget(input: {
    entityId: string;
    project: string;
    projectId?: string | null;
    contactId?: string | null;
}) {
    if (input.projectId !== undefined) return {};
    return resolveTimeProject(input.entityId, input.project, input.contactId);
}

// ── The invoice from the booked hours ─────────────────────────────────────────────────────────────
// The invoice draft is written in the ledger, the time entries are consumed there too. `local`.

define(
    'create_invoice_from_time',
    defineCatalogAction({
        name: 'create_invoice_from_time',
        group: 'projects',
        description:
            'Turn the open, billable time entries of a customer into an outgoing invoice draft, one line per project. The entries are reserved for the draft and count as billed once it is finalized; deleting the draft frees them. Returns the draft, its lines and the reserved entries.',
        schemaVersion: 2,
        input: s.billTimeInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => createInvoiceFromTime(input as never),
    }),
);

// ── The time tracking ───────────────────────────────────────────────────────────────────────────
// The time entries live in the ledger. `local`.

define(
    'start_tracking',
    defineCatalogAction({
        name: 'start_tracking',
        group: 'projects',
        description:
            'Start a running time entry for an entity, now or at the time you name. Refuses while another entry of the entity is running: stop that one first. Returns the running entry.',
        schemaVersion: 1,
        input: s.startTrackingInput,
        effects: 'local',
        onCopy: 'offline',
        offline: { newId: { path: 'id', prefix: 't_' }, stamp: stampStart, row: TIME_ENTRY },
        run: (input) => startTracking({ ...input, ...timeTarget(input) }),
    }),
);

define(
    'stop_tracking',
    defineCatalogAction({
        name: 'stop_tracking',
        group: 'projects',
        description: 'Stop a running time entry and write its end time. Returns the stopped entry.',
        schemaVersion: 1,
        input: s.stopTrackingInput,
        effects: 'local',
        onCopy: 'offline',
        offline: { stamp: stampStop, row: TIME_ENTRY },
        run: (input) => stopTracking(input.entityId, input.id, input.endedAt),
    }),
);

define(
    'add_time_entry',
    defineCatalogAction({
        name: 'add_time_entry',
        group: 'projects',
        description:
            'Add a time entry (the work done, its duration and its note) to an entity. Returns the created entry.',
        schemaVersion: 1,
        input: s.addTimeEntryInput,
        effects: 'local',
        onCopy: 'offline',
        offline: { newId: { path: 'id', prefix: 't_' }, row: TIME_ENTRY },
        run: (input) => addTimeEntry({ ...input, ...timeTarget(input) }),
    }),
);

define(
    'update_time_entry',
    defineCatalogAction({
        name: 'update_time_entry',
        group: 'projects',
        description:
            'Update one time entry by id. Merges — fields you leave out are preserved. Refuses an entry that is on an invoice or a draft. Returns the updated entry.',
        schemaVersion: 2,
        input: s.updateTimeEntryInput,
        effects: 'local',
        onCopy: 'offline',
        offline: { row: TIME_ENTRY },
        run: (input) => updateTimeEntry(input as never),
    }),
);

define(
    'remove_time_entry',
    defineCatalogAction({
        name: 'remove_time_entry',
        group: 'projects',
        description: 'Remove one time entry by id. Refuses an entry that is on an invoice or a draft. Irreversible.',
        schemaVersion: 1,
        input: s.removeTimeEntryInput,
        effects: 'local',
        onCopy: 'offline',
        offline: { row: TIME_ENTRY },
        run: (input) => removeTimeEntry(input.id),
    }),
);

define(
    'assign_time_project',
    defineCatalogAction({
        name: 'assign_time_project',
        group: 'projects',
        description:
            'Assign a time entry to a manifest project, or clear the assignment by passing null. Returns the updated entry.',
        schemaVersion: 1,
        input: s.assignTimeProjectInput,
        effects: 'local',
        onCopy: 'offline',
        offline: { row: TIME_ENTRY },
        run: (input) => assignTimeProject(input.id, input.projectId),
    }),
);

// ── The ELSTER config: the children ─────────────────────────────────────────────────────────────
// The ELSTER config is a local file. `local`.

define(
    'upsert_kind',
    defineCatalogAction({
        name: 'upsert_kind',
        group: 'workspace',
        description:
            "Insert or update one child (Kind) in an entity's private income-tax (ESt) config, matched by its key. Returns the updated ESt config.",
        schemaVersion: 1,
        input: s.kindInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => upsertKind(input.entityId, input.kind),
    }),
);

define(
    'remove_kind',
    defineCatalogAction({
        name: 'remove_kind',
        group: 'workspace',
        description: "Remove one child (Kind) from an entity's private income-tax (ESt) config, matched by its key.",
        schemaVersion: 1,
        input: z.object({
            entityId: s.entityIdSchema,
            key: z.string().min(1).describe("The child's key in the entity's ESt config."),
        }),
        effects: 'local',
        onCopy: 'live',
        run: (input) => removeKind(input.entityId, input.key),
    }),
);

// ── The classification rules ───────────────────────────────────────────────────────────────────
// A local rules file — no ledger, no network. `local`.

define(
    'remember_rule',
    defineCatalogAction({
        name: 'remember_rule',
        group: 'crossSystem',
        description:
            'Remember a classification rule for an entity: a pattern on the booking text and the category it maps to. Later bookings that match the pattern are classified automatically. Returns the stored rule.',
        schemaVersion: 1,
        input: s.rememberRuleInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => rememberRule(input.entityId, input.pattern, input.category, { ausnahmen: input.exceptions }),
    }),
);

define(
    'save_needle_list',
    defineCatalogAction({
        name: 'save_needle_list',
        group: 'crossSystem',
        description:
            "Replace one of an entity's needle lists — the terms that mark a booking as one of the entity's own sides (own accounts, private or shareholder counterparties, KSK identifiers, revenue counterparties). The whole list is written as given. Returns the cleaned terms.",
        schemaVersion: 1,
        input: s.needleListInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => saveNeedleList(input.entityId, input.list, input.entries),
    }),
);

define(
    'save_aufwand_regeln',
    defineCatalogAction({
        name: 'save_aufwand_regeln',
        group: 'crossSystem',
        description:
            "Replace an entity's supplier → category rules wholesale — the patterns that book an expense into an EÜR category before the built-in keyword list applies. Rules you leave out are gone; the exceptions of a rule ride along untouched. Returns the cleaned rules.",
        schemaVersion: 1,
        input: s.aufwandRegelnInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => saveAufwandRegeln(input.entityId, input.rules),
    }),
);

// ── The document rules (Dokumentregeln) ─────────────────────────────────────────────────────────
// The rules themselves are a local file — `local`. The „Zurücknehmen" write touches the document
// in the DMS, which may BE Paperless: `external`.

define(
    'save_document_rules',
    defineCatalogAction({
        name: 'save_document_rules',
        group: 'documentWorkflow',
        description:
            "Replace an entity's document rules (the patterns that classify an incoming document by its content). The whole list is written as given; rules you leave out are gone.",
        schemaVersion: 1,
        input: s.saveDokumentRegelnInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => saveDokumentRegeln(input.entityId, input.rules),
    }),
);

define(
    'remember_document_rule_from_document',
    defineCatalogAction({
        name: 'remember_document_rule_from_document',
        group: 'documentWorkflow',
        description:
            "Derive a document rule from one document's own text and remember it for the entity, so similar documents are classified the same way next time. Returns the stored rule.",
        schemaVersion: 1,
        input: s.documentValuesInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => rememberDokumentRegelFromDocument(input.entityId, input.doc, input.pattern),
    }),
);

define(
    'undo_document_rule',
    defineCatalogAction({
        name: 'undo_document_rule',
        group: 'documentWorkflow',
        description:
            "Undo one document rule: the rule is removed and the document's own classification in the DMS is reverted to what the rule had changed. Writes to the DMS, which may be Paperless.",
        schemaVersion: 1,
        input: z.object({
            entityId: s.entityIdSchema,
            documentId: s.documentIdSchema.describe('The document whose rule is undone, by its id in the DMS.'),
        }),
        effects: 'external',
        onCopy: 'live',
        run: (input) => nimmDokumentRegelZurueck(providerFor(input.entityId), input.entityId, input.documentId),
    }),
);

// ── The filing register ─────────────────────────────────────────────────────────────────────────
// The ledger only. `local`.

define(
    'record_filing',
    defineCatalogAction({
        name: 'record_filing',
        group: 'reconcile',
        description:
            'Record that a statutory declaration/payment has been submitted and/or paid — the "erledigt" side of the Fristen system. Keyed by (entityId, kind, period); an existing entry is MERGE-updated (omitted fields preserved). Once recorded, list_upcoming_deadlines marks that Steuertermin eingereicht/bezahlt instead of nagging. A USt-VA Zahllast is three distinct numbers: declaredAmount (Anmeldungssoll, Kz 83), amount (actually paid) and surcharge (Säumniszuschlag, never USt). Returns the filing row.',
        schemaVersion: 1,
        input: s.filingInput,
        effects: 'local',
        onCopy: 'live',
        requiresCapability: 'taxFiling',
        precondition: {
            table: 'filings',
            key: [
                { column: 'entity_id', input: 'entityId' },
                { column: 'kind', input: 'kind' },
                { column: 'period', input: 'period' },
            ],
        },
        idempotent: true,
        run: (input) => recordFiling(input),
    }),
);

define(
    'remove_filing',
    defineCatalogAction({
        name: 'remove_filing',
        group: 'reconcile',
        description:
            'Delete a filing register entry (entityId, kind, period). Use to undo a mistaken record_filing. Returns { removed }.',
        schemaVersion: 1,
        input: s.filingKeyInput,
        effects: 'local',
        onCopy: 'live',
        precondition: {
            table: 'filings',
            key: [
                { column: 'entity_id', input: 'entityId' },
                { column: 'kind', input: 'kind' },
                { column: 'period', input: 'period' },
            ],
        },
        destructive: true,
        idempotent: true,
        run: (input) => ({ removed: removeFiling(input.entityId, input.kind, input.period) }),
    }),
);

define(
    'attach_filing_document',
    defineCatalogAction({
        name: 'attach_filing_document',
        group: 'reconcile',
        description:
            'Link a DMS document to a filing-register entry — the Finanzamt response (Bescheid, Mahnung, Schreiben) or supporting proof (Übertragungsprotokoll, Zahlungsbeleg) for a submitted declaration. documentRef is DMS-agnostic: "paperless:<id>" for a Paperless-ngx document, a plain store document id for the built-in DMS. The filing must already exist (record_filing first); re-attaching the same documentRef merge-updates role/note.',
        schemaVersion: 1,
        input: s.attachFilingDocumentInput,
        effects: 'local',
        onCopy: 'live',
        idempotent: true,
        run: (input) => attachFilingDocument(input),
    }),
);

define(
    'detach_filing_document',
    defineCatalogAction({
        name: 'detach_filing_document',
        group: 'reconcile',
        description:
            'Remove one document↔filing link (entityId, kind, period, documentRef). The document itself is untouched. Returns { removed }.',
        schemaVersion: 1,
        input: s.detachFilingDocumentInput,
        effects: 'local',
        onCopy: 'live',
        destructive: true,
        idempotent: true,
        run: (input) => ({
            removed: detachFilingDocument(input.entityId, input.kind, input.period, input.documentRef),
        }),
    }),
);

define(
    'record_filing_event',
    defineCatalogAction({
        name: 'record_filing_event',
        group: 'reconcile',
        description:
            'Record what happened to a filing after it was sent: a letter with a question and its reply deadline (query), the Bescheid with its objection deadline (notice), or what the next return has to do differently (next-year). It stays in the deadlines, the calendar feed and the reminder until update_filing_event closes it. The filing must exist (record_filing first). The letter named by documentRef is attached to the filing too, and the assessed amount goes to the register, see list_assessment_differences. An objection deadline without dueDate is an ESTIMATE (four days until the notice counts as received plus one month, §§ 122, 355 AO): check it against the Rechtsbehelfsbelehrung of the notice. Returns the entry.',
        schemaVersion: 1,
        input: s.filingEventInput,
        effects: 'local',
        onCopy: 'live',
        requiresCapability: 'taxFiling',
        run: (input) => recordFilingEvent(input),
    }),
);

define(
    'update_filing_event',
    defineCatalogAction({
        name: 'update_filing_event',
        group: 'reconcile',
        description:
            'Change an entry of a filing: close it once the letter is answered, the notice checked or the note taken over (closedAt), open it again (closedAt null), move its deadline after an extension (dueDate) or change its note. Omitted fields stay. Returns the entry.',
        schemaVersion: 1,
        input: s.updateFilingEventInput,
        effects: 'local',
        onCopy: 'live',
        idempotent: true,
        run: ({ id, ...patch }) => updateFilingEvent(id, patch),
    }),
);

define(
    'remove_filing_event',
    defineCatalogAction({
        name: 'remove_filing_event',
        group: 'reconcile',
        description:
            'Delete an entry of a filing that was recorded by mistake. One that is dealt with is closed with update_filing_event instead. The letter stays attached to the filing. Returns { removed }.',
        schemaVersion: 1,
        input: z.object({ id: z.string().min(1).describe('The entry, by its id from list_filing_events.') }),
        effects: 'local',
        onCopy: 'live',
        destructive: true,
        idempotent: true,
        run: (input) => ({ removed: removeFilingEvent(input.id) }),
    }),
);

define(
    'match_document_to_store_transaction',
    defineCatalogAction({
        name: 'match_document_to_store_transaction',
        group: 'reconcile',
        description:
            'Link a Paperless invoice document to a bank transaction in the LOCAL unified store (camt:/fints:/qonto:), for closed accounts not reachable via the Qonto API. Auto-matches on amount + direction + date (or pass storeTransactionId). Writes qonto_* bank-match fields so USt-VA/EÜR aggregation works unchanged. Writes to the DMS, which is Paperless.',
        schemaVersion: 1,
        input: s.matchDocumentToStoreInput,
        effects: 'external',
        onCopy: 'live',
        idempotent: true,
        run: (input) =>
            reconcileDocumentToStore(loadPaperlessConfig(), input.documentId, {
                storeTransactionId: input.storeTransactionId,
                accountKey: input.accountKey,
                maxDayGap: input.maxDayGap,
                amountTolerance: input.amountTolerance,
                force: input.force === true,
                dryRun: input.dryRun === true,
            }),
    }),
);

// ── The booking decisions ────────────────────────────────────────────────────────────────────────
// The ledger only — the decision and its log entry are two rows in the same SQLite file. `local`.

define(
    'record_classification_decision',
    defineCatalogAction({
        name: 'record_classification_decision',
        group: 'elster',
        description:
            'Record a manual classification decision for one transaction — the category it belongs to, plus the reasoning. Returns the decision. A transaction can hold only one decision.',
        schemaVersion: 1,
        input: s.classificationDecisionInput,
        effects: 'local',
        onCopy: 'live',
        idempotent: true,
        run: (input) => recordClassificationDecision(input as never),
    }),
);

define(
    'remove_classification_decision',
    defineCatalogAction({
        name: 'remove_classification_decision',
        group: 'dms',
        description:
            'Remove the manual classification decision of one transaction, so it is classified by the rules again.',
        schemaVersion: 1,
        input: z.object({
            transactionId: z
                .string()
                .min(1)
                .describe('The transaction whose manual classification is removed, by its id.'),
        }),
        effects: 'local',
        onCopy: 'live',
        run: (input) => removeClassificationDecision(input.transactionId),
    }),
);

// ── The receipt review ───────────────────────────────────────────────────────────────────────────
// The DMS may BE Paperless, and the ledger decision reads the enriched booking list — `external`.

define(
    'confirm_beleg_decision',
    defineCatalogAction({
        name: 'confirm_beleg_decision',
        group: 'dms',
        description:
            "Confirm a receipt's classification decision: the receipt is accepted with the chosen category and the transaction it belongs to is updated. Reads the enriched booking list and writes to the DMS, which may be Paperless.",
        schemaVersion: 1,
        input: s.confirmBelegInput,
        effects: 'external',
        onCopy: 'live',
        run: (input) => confirmBelegDecision(input),
    }),
);

define(
    'undo_beleg_confirmation',
    defineCatalogAction({
        name: 'undo_beleg_confirmation',
        group: 'dms',
        description:
            'Undo a confirmed receipt decision: the confirmation is withdrawn and the receipt goes back into the open state it had before.',
        schemaVersion: 1,
        input: s.undoBelegInput,
        effects: 'external',
        onCopy: 'live',
        run: (input) => undoBelegConfirmation(input),
    }),
);

define(
    'auto_link_offene_belege',
    defineCatalogAction({
        name: 'auto_link_offene_belege',
        group: 'dms',
        description:
            "Match the entity's open receipts to its transactions by amount and date, and link each pair. With dryRun, the matches are only reported. Writes to the DMS, which may be Paperless.",
        schemaVersion: 1,
        input: s.autoLinkInput,
        effects: 'external',
        onCopy: 'live',
        run: (input) => autoLinkOffeneBelege(input.entityId, input.txIds, { dryRun: input.dryRun, path: input.path }),
    }),
);

// ── The receipt ⇄ booking links ─────────────────────────────────────────────────────────────────
// The link is written in the DMS, which may BE Paperless: `external`.

define(
    'link_document_to_transaction',
    defineCatalogAction({
        name: 'link_document_to_transaction',
        group: 'dms',
        description:
            'Link a receipt to a transaction: the receipt is marked as belonging to that booking. Writes to the DMS, which may be Paperless.',
        schemaVersion: 1,
        input: s.linkDocumentInput,
        effects: 'external',
        onCopy: 'live',
        run: (input) => linkDocumentToTransaction(input.entityId, input.documentId, input.txId, { path: input.path }),
    }),
);

define(
    'unlink_document_from_transaction',
    defineCatalogAction({
        name: 'unlink_document_from_transaction',
        group: 'dms',
        description:
            'Remove the link between a receipt and a transaction, so the receipt is open again. Writes to the DMS, which may be Paperless.',
        schemaVersion: 1,
        input: s.linkDocumentInput,
        effects: 'external',
        onCopy: 'live',
        run: (input) =>
            unlinkDocumentFromTransaction(input.entityId, input.documentId, input.txId, { path: input.path }),
    }),
);

// ── The intake (the assistant's proposal) ────────────────────────────────────────────────────────
// The write is the entity's ELSTER config — a local file. `local`.

define(
    'apply_proposal',
    defineCatalogAction({
        name: 'apply_proposal',
        group: 'dms',
        description:
            "Apply the assistant's intake proposal to an entity's private income-tax (ESt) config — the answers the person gave to the questions. Returns what was entered, as a sentence, and hints on what to check.",
        schemaVersion: 1,
        input: s.applyProposalInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => applyProposal(input.proposal as never, { entityId: input.entityId, year: input.year }),
    }),
);

// ── The receipts themselves ───────────────────────────────────────────────────────────────────────
// The DMS may BE Paperless: `external`.

define(
    'store_receipt',
    defineCatalogAction({
        name: 'store_receipt',
        group: 'dms',
        description:
            "File a receipt in the entity's DMS: the bytes are stored under the given filename and, when a transaction id is given, the receipt is linked to it. Writes to the DMS, which may be Paperless.",
        schemaVersion: 1,
        input: s.storeReceiptInput,
        effects: 'external',
        onCopy: 'live',
        mayWait: true,
        run: (input) =>
            storeReceipt(providerFor(input.entityId), {
                bytes: input.bytes,
                filename: input.filename,
                mimeType: input.mimeType,
                viewYear: input.viewYear,
                linkTxId: input.linkTxId,
                today: input.today,
                entityId: input.entityId,
                rules: input.rules as never,
                text: input.text,
                origin: input.source as never,
            }),
    }),
);

define(
    'update_receipt_metadata',
    defineCatalogAction({
        name: 'update_receipt_metadata',
        group: 'dms',
        description:
            'Update the metadata of a stored receipt — its title, its date, its tags and the values of its custom fields. Writes to the DMS, which may be Paperless.',
        schemaVersion: 1,
        input: s.updateReceiptMetadataInput,
        effects: 'external',
        onCopy: 'live',
        run: (input) => updateReceiptMetadata(providerFor(input.entityId), input.documentId, input.patch as never),
    }),
);

define(
    'delete_receipt',
    defineCatalogAction({
        name: 'delete_receipt',
        group: 'dms',
        description:
            "Delete a receipt that should not be there: the wrong file, a duplicate, a test. Refused while it belongs to a transaction, an invoice, a tax return or a contract, and in a locked year. The built-in DMS takes it out of this entity and deletes the file for good when no other entity has it (`keptBy` names the ones that do); Paperless moves the document to its trash. The call waits for the person's approval.",
        schemaVersion: 1,
        input: z.object({
            entityId: s.entityIdSchema.describe('The entity (workspace) the receipt belongs to.'),
            documentId: s.documentIdSchema.describe('The id of the document in the DMS (a number for Paperless).'),
            expectKept: z
                .boolean()
                .optional()
                .describe('Refuse when no other entity has the file, so that it cannot go for good.'),
        }),
        approval: true,
        approvalReason:
            'The built-in DMS deletes the file for good once no other entity has it, so the person decides whether it goes.',
        effects: 'external',
        onCopy: 'live',
        run: (input) => deleteReceipt(providerFor(input.entityId), input.entityId, input.documentId, input.expectKept),
    }),
);

define(
    'trash_paperless_document',
    defineCatalogAction({
        name: 'trash_paperless_document',
        group: 'dms',
        description:
            "Move a document to Paperless' trash — a soft delete: the document disappears from the lists but stays restorable for Paperless' retention window. Used to drop the worse copy of a duplicate scan. Writes to Paperless.",
        schemaVersion: 1,
        input: z.object({
            id: z.number().int().positive().describe('The id of the document to trash.'),
        }),
        effects: 'external',
        onCopy: 'live',
        run: (input) => paperlessTrashDocument(input.id),
    }),
);

// ── The recurring schedules ─────────────────────────────────────────────────────────────────────
// The provider may BE Qonto: `external`.

define(
    'reconcile_recurring_invoices',
    defineCatalogAction({
        name: 'reconcile_recurring_invoices',
        group: 'transactions',
        description:
            "Bring the recurring invoice schedules of an entity in line with the back-end: each schedule's last invoice takes the final number after finalizing, or the replacement after a cancellation. No invoice is created, changed or sent, and no period or due date moves. With dryRun the changes are only reported. Asks the invoicing back-end, which may be Qonto.",
        schemaVersion: 1,
        input: s.reconcileRecurringInput,
        effects: 'external',
        onCopy: 'live',
        run: (input) =>
            reconcileRecurringInvoices({
                entityId: input.entityId,
                dryRun: input.dryRun,
                invoices: input.invoices as never,
                path: input.path,
            }),
    }),
);

// ── The AI classification of the documents ───────────────────────────────────────────────────────
// The LLM and the DMS: `external`.

define(
    'classify_documents',
    defineCatalogAction({
        name: 'classify_documents',
        group: 'dms',
        description:
            'Let the AI read the Paperless documents and set the document type that fits each one best. A type stays as it is when the AI is unsure or finds none that fits. With dryRun, nothing is written. Returns what the AI said per document. Needs the LLM and a Paperless connection.',
        schemaVersion: 2,
        input: s.classifyDocumentsInput,
        effects: 'external',
        cancellable: true,
        run: (input, context) =>
            classifyDocuments({
                documentIds: input.documentIds,
                documentTypeId: input.documentTypeId,
                unclassified: input.unclassified,
                onlyWrong: input.onlyWrong,
                dryRun: input.dryRun,
                limit: input.limit,
                signal: context?.signal,
            }),
    }),
);

// ── The contracts ──────────────────────────────────────────────────────────────────────────────
// The ledger — a local SQLite write. `local`.

define(
    'save_contract',
    defineCatalogAction({
        name: 'save_contract',
        group: 'contracts',
        description:
            'Save a contract: its term, its payment data and its notes. With an id, only the fields you pass change; without one, a new contract is created. Returns the saved contract.',
        schemaVersion: 1,
        input: s.contractInput,
        effects: 'local',
        onCopy: 'live',
        precondition: {
            table: 'contracts',
            key: [{ column: 'id', input: 'id' }],
        },
        run: (input) => saveContractRecord(input as never),
    }),
);

define(
    'archive_contract',
    defineCatalogAction({
        name: 'archive_contract',
        group: 'contracts',
        description:
            'Archive a contract — it is hidden from the lists but keeps its data. Fails when the id is unknown. Returns { archived: id }.',
        schemaVersion: 1,
        input: z.object({
            id: z.string().min(1).describe('The id of the contract to archive.'),
        }),
        effects: 'local',
        onCopy: 'live',
        precondition: {
            table: 'contracts',
            key: [{ column: 'id', input: 'id' }],
        },
        idempotent: true,
        run: (input) => {
            archiveContractOrThrow(input.id);
            return { archived: input.id };
        },
    }),
);

define(
    'decide_contract_transaction',
    defineCatalogAction({
        name: 'decide_contract_transaction',
        group: 'contracts',
        description:
            "Decide whether a booking belongs to a contract: 'linked' (it does; a booking belongs to at most one contract) or 'rejected' (it does not, and is not offered again). A null status takes the decision back. Decide only on the user's say-so. Returns { id, txId, status }.",
        schemaVersion: 1,
        input: s.contractTransactionInput,
        effects: 'local',
        onCopy: 'live',
        idempotent: true,
        run: (input, context) => {
            // Nobody named a decider: the call's origin says who it was.
            decideContractTransaction(
                input.contractId,
                input.transactionId,
                input.status,
                decidedByOf(context, input.decidedBy),
            );
            return { id: input.contractId, txId: input.transactionId, status: input.status };
        },
    }),
);

define(
    'link_contract_document',
    defineCatalogAction({
        name: 'link_contract_document',
        group: 'contracts',
        description:
            'Attach a document to a contract with a role (contract, invoice, notice = Kündigung, confirmation = Kündigungsbestätigung or other), or detach it again with a null role. The documentRef is DMS-agnostic, for example "paperless:123". Returns { id, documentRef, role }.',
        schemaVersion: 1,
        input: s.contractDocumentInput,
        effects: 'local',
        onCopy: 'live',
        idempotent: true,
        run: (input) => {
            linkContractDocument(input.contractId, input.documentRef, input.role as never);
            return { id: input.contractId, documentRef: input.documentRef, role: input.role };
        },
    }),
);

define(
    'review_document_metadata',
    defineCatalogAction({
        name: 'review_document_metadata',
        group: 'dms',
        description:
            'Let the AI read the documents and correct their title, correspondent, document type, date and tags in Paperless; an invoice also gets its invoice fields. A correspondent or type that is missing is created. With dryRun, nothing is written. Returns the changes per document. Needs the LLM and a Paperless connection.',
        schemaVersion: 2,
        input: s.reviewMetadataInput,
        effects: 'external',
        cancellable: true,
        run: (input, context) =>
            reviewMetadata(loadPaperlessConfig(), {
                force: input.force,
                dryRun: input.dryRun,
                from: input.from,
                to: input.to,
                documentTypeIds: input.documentTypeIds,
                limit: input.limit,
                query: input.query,
                signal: context?.signal,
            }),
    }),
);

// ── The filings ─────────────────────────────────────────────────────────────────────────────────
// A snapshot may read Paperless, a submission talks to ERiC (a native library — a process): `external`.

define(
    'create_filing_snapshot',
    defineCatalogAction({
        name: 'create_filing_snapshot',
        group: 'filing',
        description:
            'Create a filing snapshot: the tax return is rendered and frozen so it can be signed and submitted later. May read Paperless. Returns the snapshot with its id.',
        schemaVersion: 2,
        input: s.createSnapshotInput,
        effects: 'external',
        requiresCapability: 'taxFiling',
        run: (input) =>
            createFilingSnapshot(input.entityId, input.year, input.formType, {
                quarter: input.quarter,
                month: input.month,
                berichtigt: input.berichtigt,
            }),
    }),
);

define(
    'lock_period',
    defineCatalogAction({
        name: 'lock_period',
        group: 'filing',
        description:
            'Lock an entity’s tax year (Festschreibung, GoBD): the books are final before filing. Writes an audit log entry. The lock cannot be lifted through the assistant. Returns the lock.',
        schemaVersion: 1,
        input: z.object({
            entityId: s.entityIdSchema,
            year: z.number().int().min(1990).max(2100).describe('The tax year to lock, e.g. 2025.'),
        }),
        approval: true,
        approvalReason:
            'The Festschreibung makes the books of a year final and cannot be lifted through the assistant, so the person decides.',
        requiresCapability: 'taxFiling',
        idempotent: true,
        effects: 'local',
        run: (input) => lockLedgerPeriod(input.entityId, input.year),
    }),
);

define(
    'sign_off_filing',
    defineCatalogAction({
        name: 'sign_off_filing',
        group: 'filing',
        description:
            'Sign off a filing snapshot — the person signs for the prepared return with a note. May read Paperless. Returns the sign-off.',
        schemaVersion: 2,
        input: s.signOffInput,
        personOnly: true,
        personOnlyReason: "It signs off the prepared return. The sign-off is the person's declaration.",
        effects: 'external',
        requiresCapability: 'taxFiling',
        run: (input) =>
            signOffFiling({
                entity: input.entityId,
                year: input.year,
                formType: input.formType,
                period: input.period,
                snapshotId: input.snapshotId,
                signedBy: input.signedBy,
                note: input.note,
            }),
    }),
);

/**
 * The PIN of a transmission. A live one takes only the PIN the person gives with the call: a stored PIN
 * would let anything that can start the app file a return.
 */
function pinForSend(input: { entityId: string; mode: string; keystorePath?: string }, pin?: string): string {
    if (pin) return pin;
    if (input.mode === 'live') throw new Error('A live transmission needs the certificate PIN with the call (`pin`).');
    const keystore = input.keystorePath ?? resolveEntityElster(input.entityId)?.keystore_path ?? '';
    return resolveElsterPin(undefined, keystore).pin;
}

define(
    'submit_filing',
    defineCatalogAction({
        name: 'submit_filing',
        group: 'filing',
        description:
            "Submit a filing to ELSTER through ERiC, in the test or the live mode. The PIN is used for this call and never stored. Returns the submission's result and what looks out of date about the ERiC in use.",
        schemaVersion: 3,
        input: s.submitFilingInput,
        personOnly: true,
        personOnlyReason: "It submits the return to ELSTER. The submission is the person's.",
        effects: 'external',
        // From another device the person types the PIN each time, and the main device submits.
        onCopy: 'sealed',
        requiresCapability: 'electronicFiling',
        rejection: notOkRejection,
        run: async (input) => {
            const { entityId: entity, pin: given, ...rest } = input;
            const pin = pinForSend(input, given);
            const warnings = await ericWarningsForSend(entity, input.year, input.formType, input.period ?? undefined);
            const result = await submitFiling({ ...rest, entity, pin });
            return { ...result, warnings: warnings.map(ericWarningText) };
        },
    }),
);

// ── The manifest (the config file) ────────────────────────────────────────────────────────────────
// The manifest is a local file — no network, no process. `local`.

define(
    'save_app_settings',
    defineCatalogAction({
        name: 'save_app_settings',
        group: 'workspace',
        description:
            "Save the app settings (the assistant's autonomy, the MCP groups, the sync intervals) into the manifest's app section. The whole section is written as given.",
        schemaVersion: 1,
        input: s.appSettingsInput,
        personOnly: true,
        personOnlyReason:
            "It writes the assistant's autonomy level and the MCP groups — the settings that decide what the assistant and any agent may do. An agent that may change them governs itself.",
        terminalOnly: true,
        effects: 'local',
        run: (input) => saveAppSettings(input.settings as never, input.path),
    }),
);

define(
    'save_elster_tax_number',
    defineCatalogAction({
        name: 'save_elster_tax_number',
        group: 'workspace',
        description:
            "Save an entity's tax number (Steuernummer) — the field every filing is keyed by. Returns the updated ELSTER config.",
        schemaVersion: 1,
        input: s.elsterTaxNumberInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => saveElsterTaxNumber(input.entityId, input.taxNumber, input.path),
    }),
);

define(
    'save_elster_betrieb',
    defineCatalogAction({
        name: 'save_elster_betrieb',
        group: 'workspace',
        description:
            "Save an entity's business details (the Stammdaten block: name, address, kind of business) into its ELSTER config. Returns the updated ELSTER config.",
        schemaVersion: 1,
        input: s.elsterBetriebInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => saveElsterBetrieb(input.entityId, input.betrieb as never, input.path),
    }),
);

define(
    'save_elster_uste',
    defineCatalogAction({
        name: 'save_elster_uste',
        group: 'workspace',
        description:
            "Save an entity's VAT year-end figures — the sum of the prepaid VAT — into its ELSTER config. Returns the updated ELSTER config.",
        schemaVersion: 1,
        input: s.elsterUsteInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => saveElsterUste(input.entityId, input.uste, input.path),
    }),
);

define(
    'save_elster_flags',
    defineCatalogAction({
        name: 'save_elster_flags',
        group: 'workspace',
        description:
            "Save a subset of an entity's filing flags (the test mode, the taxation basis, the VAT exemptions and deadlines) into its ELSTER config. Merges — flags you leave out are preserved. Returns the updated ELSTER config.",
        schemaVersion: 1,
        input: s.elsterFlagsInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => saveElsterFlags(input.entityId, input.flags, input.path),
    }),
);

define(
    'patch_entity_section',
    defineCatalogAction({
        name: 'patch_entity_section',
        group: 'workspace',
        description:
            "Apply a JSON merge patch to one entity's raw manifest section ('elster' or 'est'): null deletes a key, an object merges deeply, everything else replaces. With `jahr`, the entry of that year in the private income tax is patched instead. The write is atomic — a rejected patch leaves the file untouched. Returns the updated section.",
        schemaVersion: 1,
        input: s.entitySectionPatchInput,
        personOnly: true,
        personOnlyReason:
            "It patches the entity's raw elster or est section, which can hold the endpoints and the keys of the filing.",
        effects: 'local',
        run: (input) => {
            if (input.jahr !== undefined) {
                if (input.section !== 'est') throw new Error('Only the private income tax (est) has entries per year.');
                return patchEstJahr(input.entityId, input.jahr, input.patch, input.path);
            }
            patchEntitySection(input.entityId, input.section, input.patch, input.path);
            return input.section === 'elster'
                ? resolveEntityElster(input.entityId, input.path)
                : resolveEntityEst(input.entityId, input.path);
        },
    }),
);

define(
    'append_anlagegut',
    defineCatalogAction({
        name: 'append_anlagegut',
        group: 'workspace',
        description:
            "Add one asset to an entity's Anlageverzeichnis (the register of depreciable assets). Returns the updated ELSTER config.",
        schemaVersion: 1,
        input: s.anlagegutInput,
        personOnly: true,
        personOnlyReason:
            'The purchase price and the useful life of an asset decide the depreciation of every following year, so the person records them.',
        effects: 'local',
        run: (input) => appendAnlagegut(input.entityId, input.item as never, input.path),
    }),
);

define(
    'save_entity_country',
    defineCatalogAction({
        name: 'save_entity_country',
        group: 'workspace',
        description:
            "Save an entity's country and the tax module it implies. The values that equal the defaults are not stored. Returns the updated entity.",
        schemaVersion: 1,
        input: s.entityCountryInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => {
            saveEntityCountry(
                input.entityId,
                { country: input.country, taxModule: input.taxModule as never },
                input.path,
            );
        },
    }),
);

define(
    'save_entity_dms',
    defineCatalogAction({
        name: 'save_entity_dms',
        group: 'workspace',
        description:
            "Save an entity's document management settings — the provider (the built-in store or Paperless) and, for Paperless, its URL and token. The token is write-only: an empty value keeps the stored one.",
        schemaVersion: 1,
        input: s.entityDmsInput,
        personOnly: true,
        personOnlyReason:
            "It sets the DMS provider and the Paperless endpoint, so it decides where the entity's documents go and which server receives them.",
        effects: 'local',
        run: (input) => saveEntityDms(input.entityId, input.update, input.path),
    }),
);

define(
    'save_entity_invoicing',
    defineCatalogAction({
        name: 'save_entity_invoicing',
        group: 'workspace',
        description:
            "Save an entity's outgoing-invoicing settings — the provider (Qonto or the own numbering), the IBAN, the payment terms, the letter templates and the mail account. Merges — fields you leave out are preserved.",
        schemaVersion: 1,
        input: s.entityInvoicingInput,
        personOnly: true,
        personOnlyReason:
            'It sets the mail account the outgoing invoices go out through, so it decides where the documents and the payment data are sent.',
        effects: 'local',
        run: (input) => saveEntityInvoicing(input.entityId, input.update as never, input.path),
    }),
);

define(
    'save_est_person',
    defineCatalogAction({
        name: 'save_est_person',
        group: 'workspace',
        description:
            "Save a patch to an entity's private income-tax (ESt) person block — the name, the birth data, the reliefs. Returns the updated ESt config.",
        schemaVersion: 1,
        input: s.estPersonInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => updateEstPerson(input.entityId, input.patch as never, input.path),
    }),
);

define(
    'save_est_jahr',
    defineCatalogAction({
        name: 'save_est_jahr',
        group: 'workspace',
        description:
            "Insert or update one year of an entity's private income-tax (ESt) rows — the wages and the withholding certificates of that year. Returns the updated ESt config.",
        schemaVersion: 1,
        input: s.estJahrInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => upsertEstJahr(input.entityId, input.jahr, input.patch as never, input.path),
    }),
);

// ── The contacts ────────────────────────────────────────────────────────────────────────────────
// The contact master is a local store — no network. `local`. The IMPORT reaches the connected
// back-ends (Qonto, Paperless): `external`.

define(
    'save_contact',
    defineCatalogAction({
        name: 'save_contact',
        group: 'contacts',
        description:
            'Create a new contact in the contact master, or update one by id (merge — fields you leave out are preserved). Without an id this always INSERTS a new row; there is no name-based dedup here (that only happens on import from Qonto or Paperless), so call list_contacts first to check for an existing entry. Needs a name, or a first and last name, unless an id is given. For the one-off case, for example a new point-of-contact at a customer; the bulk sync is import_contacts. Returns the saved contact.',
        schemaVersion: 1,
        input: s.saveContactInput,
        effects: 'local',
        onCopy: 'offline',
        offline: { newId: { path: 'id', prefix: 'c_' } },
        precondition: {
            table: 'contacts',
            key: [{ column: 'id', input: 'id' }],
        },
        run: (input) => saveContact(input),
    }),
);

define(
    'remove_contact',
    defineCatalogAction({
        name: 'remove_contact',
        group: 'contacts',
        description:
            'Remove a contact from the contact master, together with its external-system links, scoped to its entity. Irreversible. Returns { removed: true }.',
        schemaVersion: 1,
        input: s.removeContactInput,
        effects: 'local',
        onCopy: 'offline',
        precondition: {
            table: 'contacts',
            key: [{ column: 'id', input: 'id' }],
        },
        destructive: true,
        idempotent: true,
        run: (input) => {
            removeContact(input.entityId, input.id);
            return { removed: true };
        },
    }),
);

define(
    'import_contacts',
    defineCatalogAction({
        name: 'import_contacts',
        group: 'contacts',
        description:
            "Pull the contacts from the entity's connected back-ends (Qonto clients, Paperless correspondents) into the contact master and link the ones that already exist. Returns how many were created, updated and skipped.",
        schemaVersion: 1,
        input: s.importContactsInput,
        effects: 'external',
        onCopy: 'live',
        run: (input) => importContacts({ entityId: input.entityId }),
    }),
);

// ── The outgoing invoices ───────────────────────────────────────────────────────────────────────
// The invoice provider is a remote service (Qonto) or the own numbering: `external`.

define(
    'finalize_outgoing_invoice',
    defineCatalogAction({
        name: 'finalize_outgoing_invoice',
        group: 'invoices',
        description:
            "Festschreiben: assign the final invoice number, freeze the invoice, render and archive it. Irreversible — the time entries the draft reserved become billed here, and the invoice is legally issued, so the call waits for the person's approval before it runs. Returns the finalized invoice.",
        schemaVersion: 1,
        input: s.invoiceRefInput,
        effects: 'external',
        onCopy: 'live',
        approval: true,
        approvalReason:
            'Finalizing gives the invoice its number and issues it legally; it cannot be undone — the person decides.',
        run: (input) => finalizeOutgoingInvoice(input.entityId, input.id, input.path),
    }),
);

define(
    'delete_outgoing_invoice_draft',
    defineCatalogAction({
        name: 'delete_outgoing_invoice_draft',
        group: 'invoices',
        description:
            'Delete a DRAFT outgoing invoice. Its reserved time entries become open again. A finalized invoice cannot be deleted this way. Returns the id of the deleted draft.',
        schemaVersion: 1,
        input: s.invoiceRefInput,
        effects: 'external',
        onCopy: 'offline',
        offline: { applies: ownInvoicing, row: OWN_INVOICE },
        destructive: true,
        idempotent: true,
        run: async (input) => {
            await deleteOutgoingInvoiceDraft(input.entityId, input.id, input.path);
            return { deleted: input.id };
        },
    }),
);

define(
    'mark_outgoing_invoice_paid',
    defineCatalogAction({
        name: 'mark_outgoing_invoice_paid',
        group: 'invoices',
        description:
            'Mark an open outgoing invoice as paid, optionally linking the credit that settled it (its booking date then counts as the payment date unless one is given). One credit may settle several invoices: call this once per invoice with the same txId. Qonto cannot hold the link, so for a Qonto invoice the app keeps it in its own books. Returns the invoice with its new status.',
        schemaVersion: 1,
        input: s.markInvoicePaidInput,
        effects: 'external',
        onCopy: 'live',
        idempotent: true,
        run: (input) =>
            markOutgoingInvoicePaid(input.entityId, input.id, {
                txId: input.txId,
                paidAt: input.paidAt,
                path: input.path,
            }),
    }),
);

define(
    'cancel_outgoing_invoice',
    defineCatalogAction({
        name: 'cancel_outgoing_invoice',
        group: 'invoices',
        description:
            'Cancel an outgoing invoice by booking a storno counter-invoice (in Qonto a credit note; open Qonto invoices only). Returns the storno with its number and the original invoice. For a preview of a Qonto credit note use cancel_qonto_invoice.',
        schemaVersion: 1,
        input: s.cancelInvoiceInput,
        effects: 'external',
        onCopy: 'live',
        approval: true,
        approvalReason:
            'It books a Stornorechnung in the business’s name and the cancellation cannot be taken back, so the person decides.',
        run: (input) => cancelOutgoingInvoice(input.entityId, input.id, { reason: input.reason, path: input.path }),
    }),
);

// ── The invoice's project ───────────────────────────────────────────────────────────────────────
// The ledger — local. `local`.

define(
    'set_invoice_project',
    defineCatalogAction({
        name: 'set_invoice_project',
        group: 'invoices',
        description:
            "Assign an outgoing invoice to one of the entity's projects. Throws when the project does not exist. Returns what changed.",
        schemaVersion: 1,
        input: s.invoiceProjectInput,
        effects: 'external',
        onCopy: 'live',
        idempotent: true,
        run: (input) =>
            assignInvoiceProject(input.entityId, input.invoiceId, input.projectId, input.decidedBy ?? undefined),
    }),
);

define(
    'clear_invoice_project',
    defineCatalogAction({
        name: 'clear_invoice_project',
        group: 'invoices',
        description:
            'Take back the project assignment of an outgoing invoice. Returns the invoice and whether there was one to take back.',
        schemaVersion: 1,
        input: s.clearInvoiceProjectInput,
        effects: 'external',
        onCopy: 'live',
        idempotent: true,
        run: (input) => assignInvoiceProject(input.entityId, input.invoiceId, undefined, input.decidedBy ?? undefined),
    }),
);

// ── The recurring schedules ─────────────────────────────────────────────────────────────────────
// The schedule list lives in the manifest — a local file. `local`.

define(
    'save_schedule',
    defineCatalogAction({
        name: 'save_schedule',
        group: 'invoices',
        description:
            'Create or update a recurring schedule — the template of an invoice and the interval it repeats in. Returns the saved schedule with its id.',
        schemaVersion: 1,
        input: s.scheduleInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => saveSchedule(input.schedule as never),
    }),
);

define(
    'set_schedule_project',
    defineCatalogAction({
        name: 'set_schedule_project',
        group: 'invoices',
        description:
            'Attach a recurring schedule to a project of the same customer, or detach it with projectId null. Throws, and writes nothing, when the project does not exist or belongs to another customer. With dryRun the assignment is only checked. Returns the schedule.',
        schemaVersion: 1,
        input: s.scheduleProjectInput,
        effects: 'local',
        onCopy: 'live',
        idempotent: true,
        run: (input) => setScheduleProject(input.entityId, input.id, input.projectId, { dryRun: input.dryRun }),
    }),
);

define(
    'create_recurring_invoice_draft',
    defineCatalogAction({
        name: 'create_recurring_invoice_draft',
        group: 'invoices',
        description:
            "Create a DRAFT invoice from a recurring schedule's template and advance the schedule (roll the period forward). Returns the created draft and the advanced schedule. With `dryRun` nothing is created — the prepared invoice input is returned instead.",
        schemaVersion: 1,
        input: s.createRecurringDraftInput,
        effects: 'external',
        onCopy: 'live',
        run: (input) =>
            createRecurringInvoiceDraft(input.id, {
                today: input.today,
                dryRun: input.dryRun,
                advance: input.advance,
                path: input.path,
            }),
    }),
);

// ── The privacy acknowledgement ─────────────────────────────────────────────────────────────────
// A local file in the user data dir. `local`.

define(
    'acknowledge_privacy',
    defineCatalogAction({
        name: 'acknowledge_privacy',
        group: 'workspace',
        description:
            "Record that the person read the tax administration's privacy notice, as the licence duty demands before the first ELSTER send. Returns the version and the time of the confirmation. With `showOnly` it answers with the notice, its version and the confirmation on file, and records nothing.",
        schemaVersion: 2,
        input: s.acknowledgePrivacyInput,
        personOnly: true,
        personOnlyReason:
            "It records that the PERSON read the tax administration's privacy notice — a licence duty. An agent's acknowledgement is not the person's.",
        effects: 'local',
        onCopy: 'here',
        run: async (input) => {
            const current = String(PRIVACY_NOTICE_VERSION);
            // `showOnly` reads and writes nothing — the confirmation on file comes back as it is.
            if (input.showOnly === true) {
                const { logPath } = await getEricStatus();
                return {
                    version: current,
                    notice: privacyNoticeText(),
                    logFileNotice: fmt(logFileNoticeText(), { path: logPath }),
                    acknowledged: readPrivacyAck(),
                };
            }
            if (input.version !== current) {
                throw new Error(
                    input.version
                        ? `The notice in use is version ${current}, not ${input.version}. Read it with showOnly and confirm that one.`
                        : `Give the version of the notice you read. Read it with showOnly; the one in use is ${current}.`,
                );
            }
            return acknowledgePrivacy(undefined, new Date(input.now ?? Date.now()));
        },
    }),
);

// ── The assistant's approval requests ───────────────────────────────────────────────────────────
// The approval store is a local ledger — no network. `local`.

define(
    'decide_approval_request',
    defineCatalogAction({
        name: 'decide_approval_request',
        group: 'workspace',
        description:
            "Decide one of the assistant's pending approval requests — approve or reject it. A submission request cannot be approved this way: it is approved by sending it, with the keystore PIN the app asks for.",
        schemaVersion: 1,
        input: s.decideApprovalInput,
        personOnly: true,
        personOnlyReason:
            "It decides the assistant's own approval requests, so an agent could approve the writes it queued itself. Only the person decides a request.",
        terminalOnly: true,
        effects: 'local',
        onCopy: 'here',
        run: (input) => decideApprovalRequest(input.id, input.decision),
    }),
);

// ── The setup of a new entity ───────────────────────────────────────────────────────────────────
// The manifest — a local file. `local`.

define(
    'apply_entity_setup',
    defineCatalogAction({
        name: 'apply_entity_setup',
        group: 'workspace',
        description:
            'Write a new entity into the manifest: its name, its kind (private or business), the accounts it takes over and its per-entity sections. Creates the manifest when there is none yet. Only the name is required. One validated write — on failure nothing lands on disk. Returns the id of the new entity.',
        schemaVersion: 2,
        input: s.entitySetupInput,
        personOnly: true,
        personOnlyReason:
            'It writes a new entity with its accounts and its sections — a new workspace where the data goes.',
        effects: 'local',
        run: (input) => applyEntitySetup(input.draft, input.path ?? getManifestPath()),
    }),
);

// ── The account connections ────────────────────────────────────────────────────────────────────
// The import writes the store — local. The Qonto and FinTS connections write the .env file — a
// local file, but the credentials are secrets: `external` so the journal row says so too.

define(
    'import_account_file',
    defineCatalogAction({
        name: 'import_account_file',
        group: 'transactions',
        description:
            'Import a bank export (CAMT.052/053, PayPal, Qonto XLS, Amazon orders) into the store and fold it into the ledger. Give the path of a file or of a CAMT folder, or the name and the content of one file. Everything the import adds carries one batch id, so a wrong import can be taken back as a whole with undo_import_batch.',
        schemaVersion: 2,
        input: s.accountImportInput,
        effects: 'local',
        onCopy: 'live',
        run: ({ format, path, filename, bytesBase64, full }) => {
            if (path !== undefined && filename === undefined && bytesBase64 === undefined) {
                return importFromPath(format, path, { full });
            }
            if (path === undefined && filename !== undefined && bytesBase64 !== undefined) {
                return runImport(format, filename, Buffer.from(bytesBase64, 'base64'), { full });
            }
            throw new Error('Give either path, or filename and bytesBase64.');
        },
    }),
);

define(
    'import_bmf_rates',
    defineCatalogAction({
        name: 'import_bmf_rates',
        group: 'workspace',
        description:
            'Fetch the official exchange rates of the tax administration (BMF) for one year, or read them from its saved CSV, and write them into the local rates file. With dryRun, nothing is written. Returns the year, the currencies and how many rates were added and updated.',
        schemaVersion: 2,
        input: s.bmfRatesInput,
        // The rates decide the tax: an agent may fetch the official ones, never bring its own.
        agentOmittedFields: ['csv'],
        effects: 'external',
        run: (input) => importBmfRates(input),
    }),
);

// ── The user's own settings ────────────────────────────────────────────────────────────────────
// The settings file in the user data dir — a local file. `local`.

define(
    'patch_user_settings',
    defineCatalogAction({
        name: 'patch_user_settings',
        group: 'workspace',
        description:
            "Change the user's own settings — the ones of this machine, not of an entity: the assistant switch, the backup folder, the welcome state. Merges — fields you leave out are preserved. Returns the saved settings.",
        schemaVersion: 1,
        input: s.userSettingsInput,
        personOnly: true,
        personOnlyReason:
            "It writes the user's own settings: the assistant switch and the agent choice (what the assistant may do), and the backup folder and the backup recipient — the key every encrypted backup is sealed to. Both the gate and the key to the data stay with the person.",
        terminalOnly: true,
        effects: 'local',
        onCopy: 'here',
        run: (input) => patchUserSettings(input.patch),
    }),
);

define(
    'connect_qonto',
    defineCatalogAction({
        name: 'connect_qonto',
        group: 'qonto',
        description:
            'Store the Qonto API credentials (login, secret key, environment) in the local .env file, so the sync can fetch the transactions and invoices. The credentials never leave this computer.',
        schemaVersion: 1,
        input: s.connectQontoInput,
        personOnly: true,
        personOnlyReason: "It stores the API key of the person's bank account and decides which bank the app talks to.",
        effects: 'external',
        run: (input) =>
            connectQonto({
                login: input.login,
                secretKey: input.secretKey,
                env: input.env,
                bankAccountId: input.bankAccountId,
            }),
    }),
);

define(
    'connect_fints',
    defineCatalogAction({
        name: 'connect_fints',
        group: 'transactions',
        description:
            'Add or update a FinTS account in the manifest and store its PIN in the local .env file. The PIN is asked for again at every sync (the bank demands it) — this is only the stored copy.',
        schemaVersion: 1,
        input: s.connectFintsInput,
        personOnly: true,
        personOnlyReason:
            "It adds the bank connection with the FinTS server URL — the remote endpoint the account's data is fetched from.",
        effects: 'external',
        run: (input) =>
            connectFints({
                name: input.name,
                url: input.url,
                blz: input.blz,
                user_id: input.userId,
                product_id: input.productId,
                product_version: input.productVersion,
                pin: input.pin,
            }),
    }),
);

// ── The findings, the reviews and the reminders ─────────────────────────────────────────────────
// These act on ONE booking or ONE finding of one entity-year. The write itself is a ledger or a
// local file — `local`.

define(
    'mark_hint_done',
    defineCatalogAction({
        name: 'mark_hint_done',
        group: 'elster',
        description:
            'Mark one finding of the „Vor der Abgabe klären" list as checked. The finding is recomputed first, so the stored fingerprint is the one that was on screen. An unknown key is refused. Returns the key, the year and the fingerprint.',
        schemaVersion: 1,
        input: s.hintInput,
        effects: 'external',
        onCopy: 'live',
        idempotent: true,
        run: async (input, context) => {
            const session = sessionOf(context);
            const entity = entityOfId(session, input.entityId);
            const hints = await loadHinweise(session, entity, input.year, { today: input.today, alle: true });
            const hint = hints.find((h) => h.key === input.key);
            if (!hint)
                throw new Error(
                    `No insight “${input.key}” for ${entity.name} ${input.year}. Available: ${hints.map((h) => h.key).join(', ') || '—'}`,
                );
            markHinweisOk(entity.id, hint, input.year, { today: input.today });
            session.invalidate(entity.id);
            return { ok: true, hinweis: hint.key, jahr: input.year, fingerprint: hint.fingerprint! };
        },
    }),
);

define(
    'confirm_classification',
    defineCatalogAction({
        name: 'confirm_classification',
        group: 'elster',
        description:
            'Confirm the category of one booking, so it counts as decided. A booking that was rebooked by hand is refused — the hand-made decision wins. Returns the booking id and the confirmed category.',
        schemaVersion: 1,
        input: s.confirmClassificationInput,
        effects: 'external',
        onCopy: 'live',
        idempotent: true,
        run: async (input, context) => {
            const session = sessionOf(context);
            const entity = entityOfId(session, input.entityId);
            const { rows } = await loadZuPruefen(session, entity, input.year);
            const row = rows.find((r) => r.id === input.transactionId);
            if (!row)
                throw new Error(`Booking ${input.transactionId} is not up for review in ${entity.name} ${input.year}.`);
            if (row.grund === 'unklassifiziert')
                throw new Error('An unclassified booking has nothing to confirm — change its category instead.');
            if (row.grund === 'erstattung')
                throw new Error('The payment is probably a refund — answer "Does this belong to that payment?" first.');
            const record = confirmClassification({
                transactionId: input.transactionId,
                category: row.category,
                decidedBy: decidedByOf(context, input.decidedBy),
            });
            session.invalidate(entity.id);
            return { ok: true, id: record.transactionId, category: record.category };
        },
    }),
);

define(
    'resolve_refund',
    defineCatalogAction({
        name: 'resolve_refund',
        group: 'elster',
        description:
            'Take back the link between a refund booking and its original booking, so the refund is booked on its own again. Returns whether a link was there.',
        schemaVersion: 1,
        input: s.resolveRefundInput,
        effects: 'external',
        onCopy: 'live',
        idempotent: true,
        run: (input, context) => {
            const session = sessionOf(context);
            const entity = entityOfId(session, input.entityId);
            const ok = removeErstattungLink(input.transactionId);
            session.invalidate(entity.id);
            return { ok };
        },
    }),
);

define(
    'unassign_project',
    defineCatalogAction({
        name: 'unassign_project',
        group: 'elster',
        description:
            'Take the project away from one or more bookings. A matching rule may still assign one afterwards. Returns the bookings that changed.',
        schemaVersion: 1,
        input: s.unassignProjectInput,
        effects: 'local',
        onCopy: 'live',
        idempotent: true,
        run: (input, context) => {
            const session = sessionOf(context);
            const entity = entityOfId(session, input.entityId);
            const removed = nimmProjektEntscheidungZurueck(input.transactionIds, {
                teilNr: input.partNumber,
                decidedBy: decidedByOf(context, input.decidedBy),
            });
            session.invalidate(entity.id);
            return { ok: removed.length > 0, zurueckgenommen: removed };
        },
    }),
);

define(
    'draft_reminder',
    defineCatalogAction({
        name: 'draft_reminder',
        group: 'invoices',
        description:
            'Draft the text of one reminder stage for an open, overdue invoice. Writes at most the note that a draft was made — never that the reminder went out. Returns the draft text with the recipient, the amount and the due date.',
        schemaVersion: 1,
        input: s.draftReminderInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => entwerfeMahnung(input.entityId, input.invoiceId, input.stage, { today: input.today }),
    }),
);

define(
    'mark_reminder_sent',
    defineCatalogAction({
        name: 'mark_reminder_sent',
        group: 'invoices',
        description:
            'Record that one reminder stage of an open claim went out. It sends nothing itself — the reminder is written by hand. Returns the invoice, the stage and the day.',
        schemaVersion: 1,
        input: s.reminderStageInput,
        effects: 'external',
        onCopy: 'live',
        idempotent: true,
        run: (input) => markiereMahnungVersandt(input.entityId, input.invoiceId, input.stage, { datum: input.today }),
    }),
);

define(
    'save_split',
    defineCatalogAction({
        name: 'save_split',
        group: 'elster',
        description:
            'Write the split of one booking: its parts, each with an amount, a category and a VAT rate — or the Bewirtung preset (`bewirtung: true`), which splits the booking 70 % into “4654 Bewirtungskosten” and the rest into “4654 Nicht abziehbare Bewirtungskosten”. In a filed period nothing is written unless `despiteFiling` is set — then the answer asks for the confirmation. Returns the saved parts and the hint about double counting.',
        schemaVersion: 1,
        input: s.splitInput,
        effects: 'external',
        onCopy: 'live',
        idempotent: true,
        run: async (input, context) => {
            const session = sessionOf(context);
            const entity = entityOfId(session, input.entityId);
            return saveSplitFor(entity.id, input.year, input.transactionId, {
                parts: input.parts,
                bewirtung: input.bewirtung,
                vatRate: input.vatRate,
                trotzAbgabe: input.despiteFiling,
                decidedBy: decidedByOf(context, input.decidedBy),
            });
        },
    }),
);

define(
    'unassign_split',
    defineCatalogAction({
        name: 'unassign_split',
        group: 'elster',
        description:
            'Take the split of one booking back: the booking counts as a whole again. In a filed period nothing is written unless `despiteFiling` is set — then the answer asks for the confirmation. Returns what applies afterwards.',
        schemaVersion: 1,
        input: s.splitInput,
        effects: 'external',
        onCopy: 'live',
        idempotent: true,
        run: async (input, context) => {
            const session = sessionOf(context);
            const entity = entityOfId(session, input.entityId);
            return hebeAufteilungAuf(session, entity, input.year, input.transactionId, {
                trotzAbgabe: input.despiteFiling,
                decidedBy: decidedByOf(context, input.decidedBy),
            });
        },
    }),
);

define(
    'assign_project',
    defineCatalogAction({
        name: 'assign_project',
        group: 'elster',
        description:
            'Assign bookings to a project, or take the assignment back. A null project id means "no project", which wins over a matching rule. A rule can be remembered along with it, so later bookings follow it. Bookings that are not expenses of the year are skipped, not written. Returns the bookings that changed, stayed, followed the rule and were skipped.',
        schemaVersion: 1,
        input: s.assignProjectFullInput,
        effects: 'external',
        onCopy: 'live',
        idempotent: true,
        run: async (input, context) => {
            const session = sessionOf(context);
            const entity = entityOfId(session, input.entityId);
            return weiseProjektZu(session, entity, input.year, input.transactionIds, input.projectId, {
                teilNr: input.partNumber,
                decidedBy: decidedByOf(context, input.decidedBy),
                regel: input.rule ? { muster: input.rule.pattern, ausnahmen: input.rule.exceptions } : undefined,
            });
        },
    }),
);

define(
    'save_eric_home',
    defineCatalogAction({
        name: 'save_eric_home',
        group: 'workspace',
        description:
            'Save the folder the ERiC runtime uses for an entity. A blank value clears it. Returns the updated ELSTER config. `read_eric_status` says which ERiC is used then.',
        schemaVersion: 2,
        input: s.ericHomeInput,
        personOnly: true,
        personOnlyReason:
            'It sets the folder the ERiC runtime is loaded from, so it decides which code and which plugins handle the submission.',
        effects: 'local',
        run: (input) => saveEricHome(input.entityId, input.ericHome, input.path),
    }),
);

define(
    'save_keystore_path',
    defineCatalogAction({
        name: 'save_keystore_path',
        group: 'workspace',
        description:
            'Save the path of the ELSTER certificate of an entity. A blank value clears it. The matching PIN lives in the OS keyring, never here. Returns the updated ELSTER config.',
        schemaVersion: 1,
        input: s.keystorePathInput,
        personOnly: true,
        personOnlyReason: 'It sets the path of the ELSTER certificate — the key pair the return is signed with.',
        effects: 'local',
        run: (input) => saveKeystorePath(input.entityId, input.keystorePath, input.path),
    }),
);

define(
    'save_elster_submitter',
    defineCatalogAction({
        name: 'save_elster_submitter',
        group: 'workspace',
        description:
            'Save the submitter identity of an entity: the id of the submitting software and the id of the data provider. A blank value clears the field. Returns the updated ELSTER config.',
        schemaVersion: 1,
        input: s.elsterSubmitterInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) =>
            saveElsterSubmitter(
                input.entityId,
                { herstellerId: input.herstellerId, datenlieferant: input.datenlieferant },
                input.path,
            ),
    }),
);

define(
    'claim_support_prompt',
    defineCatalogAction({
        name: 'claim_support_prompt',
        group: 'workspace',
        description:
            'Claim the support prompt for one tax year: it is recorded as shown, so the same year is never asked about twice. Returns whether the prompt should be shown now — false when the year was asked about already or the channel does not allow it.',
        schemaVersion: 1,
        input: s.supportPromptInput,
        effects: 'local',
        onCopy: 'here',
        run: (input) => claimSupportPrompt(input.year, input.allowed),
    }),
);

define(
    'record_invoice_mail_attempt',
    defineCatalogAction({
        name: 'record_invoice_mail_attempt',
        group: 'invoices',
        description:
            'Append one send attempt of an invoice mail to the history: when it was tried, to whom, from which address, and whether the server accepted it. Metadata only — never the text and never a credential. Returns the id of the new history row.',
        schemaVersion: 1,
        input: s.invoiceMailAttemptInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) =>
            withLedger((db) =>
                recordInvoiceMail(db, {
                    entityId: input.entityId,
                    invoiceId: input.invoiceId,
                    invoiceNumber: input.invoiceNumber,
                    at: input.at,
                    from: input.from,
                    to: input.to,
                    subject: input.subject,
                    messageId: input.messageId,
                    result: input.result,
                    error: input.error,
                }),
            ),
    }),
);

define(
    'record_invoice_sent',
    defineCatalogAction({
        name: 'record_invoice_sent',
        group: 'invoices',
        description:
            'Write the note of a successful send onto the invoice: when it went out, to whom and with which message id. The invoice then counts as sent and is not mailed again. Returns whether the note was written.',
        schemaVersion: 1,
        input: s.invoiceSentLogInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => {
            const log: SentLog = { sentAt: input.sentAt, sentTo: input.sentTo, messageId: input.messageId };
            const next = applySentLog(
                loadRecurringInvoices(),
                input.entityId,
                { invoiceId: input.invoiceId, invoiceNumber: input.invoiceNumber },
                log,
            );
            if (!next) return false;
            saveRecurringInvoices(next);
            return true;
        },
    }),
);

// ── The zvE (the tax assessment) ─────────────────────────────────────────────────────────────────
// The recorded Bescheid values live in the ledger — `local`. The proposal reads a Paperless
// document and writes NOTHING, so it is a `read`: the person confirms the figure before it is
// recorded, and an agent may look but not decide.

define(
    'record_zve',
    defineCatalogAction({
        name: 'record_zve',
        group: 'filing',
        description:
            "Record (or replace) one year's zu versteuerndes Einkommen (zvE, the taxable income, not the tax) as read off a Bescheid. The value is written to the ledger and shows up in the zvE list from then on. Returns the recorded row.",
        schemaVersion: 1,
        input: s.recordZvEInput,
        effects: 'local',
        onCopy: 'live',
        requiresCapability: 'incomeTax',
        defaultEntityKind: 'privat',
        run: (input) =>
            recordZvE({
                jahr: input.jahr,
                betrag: input.betrag,
                entityId: input.entityId,
                belegId: input.belegId ?? null,
                notiz: input.notiz ?? null,
            }),
    }),
);

define(
    'remove_zve',
    defineCatalogAction({
        name: 'remove_zve',
        group: 'filing',
        description:
            "Remove one year's recorded taxable income (zvE) — the row a wrong Bescheid left behind. Returns whether a row was removed.",
        schemaVersion: 1,
        input: s.removeZvEInput,
        effects: 'local',
        onCopy: 'live',
        requiresCapability: 'incomeTax',
        defaultEntityKind: 'privat',
        run: (input) => removeZvE(input.jahr, { entityId: input.entityId }),
    }),
);

define(
    'suggest_zve',
    defineCatalogAction({
        name: 'suggest_zve',
        group: 'filing',
        description:
            'Propose the taxable income (zvE) from the OCR text of a Paperless Bescheid: the proposed amount, the tax year and the matching lines verbatim. Reads only — nothing is written, and a person confirms the figure before it is recorded.',
        schemaVersion: 1,
        input: s.suggestZvEInput,
        effects: 'read',
        requiresCapability: 'incomeTax',
        defaultEntityKind: 'privat',
        network: true,
        run: (input) => suggestZvEFromDocument(input.belegId),
    }),
);

// ── The recurring invoices ──────────────────────────────────────────────────────────────────────
// The schedules live in the manifest — a local file. The report is a `read`; the mail reaches the
// network — `external`, and it needs the person's nod: a mail in the customer's name is not the
// agent's to send.

define(
    'list_recurring_schedules',
    defineCatalogAction({
        name: 'list_recurring_schedules',
        group: 'invoices',
        description:
            'List the recurring invoice schedules with their next period, their amount and how urgent they are: every schedule, or only the ones that are overdue or due soon. Read-only: nothing is written and nothing is journaled. Returns the schedules as data.',
        schemaVersion: 1,
        input: s.recurringDashboardInput,
        effects: 'read',
        network: false,
        run: (input) =>
            recurringDashboard({
                entityId: input.entityId,
                today: input.today,
                leadDays: input.leadDays,
                actionableOnly: input.actionableOnly ?? false,
                path: input.path ?? undefined,
            }),
    }),
);

define(
    'list_due_recurring_invoices',
    defineCatalogAction({
        name: 'list_due_recurring_invoices',
        group: 'invoices',
        description:
            'List the recurring invoices that are due: the schedules that are overdue or fall due within the reminder window, with their amounts and due dates. Read-only: nothing is written and nothing is journaled. Returns the due schedules as data.',
        schemaVersion: 1,
        input: s.recurringDashboardInput.omit({ actionableOnly: true }),
        effects: 'read',
        network: false,
        run: (input) =>
            recurringDashboard({
                entityId: input.entityId,
                today: input.today,
                leadDays: input.leadDays,
                actionableOnly: true,
                path: input.path ?? undefined,
            }),
    }),
);

define(
    'preview_recurring_invoice_email',
    defineCatalogAction({
        name: 'preview_recurring_invoice_email',
        group: 'invoices',
        description:
            "The mail for a recurring schedule's most recently issued invoice, exactly as send_recurring_invoice_email would send it: recipient, subject, text, unfilled placeholders, when the app already sent this invoice, and the `digest` the send asks for. Nothing is sent. Read-only.",
        schemaVersion: 1,
        input: s.recurringEmailInput,
        effects: 'read',
        network: false,
        run: (input) => recurringEmail(input.id, undefined, input.templateId),
    }),
);

define(
    'send_recurring_invoice_email',
    defineCatalogAction({
        name: 'send_recurring_invoice_email',
        group: 'invoices',
        description:
            "Send the invoice mail of a recurring schedule: the schedule's most recently issued invoice goes to the customer, with its PDF attached; the send is noted in the invoice's mail history. Refused while the invoice is a draft. The recipient, the wording and the sending account come from the entity's own setup: call preview_recurring_invoice_email first and repeat its `to` and `digest`, so a mail that changed since is refused. Needs the person's approval: the mail goes out in the business's name and cannot be taken back.",
        schemaVersion: 2,
        input: s.sendRecurringEmailInput,
        approval: true,
        approvalReason:
            'The mail goes out in the business’s name, to the customer, and cannot be taken back once it is out. The person decides that it goes out.',
        effects: 'external',
        onCopy: 'live',
        run: (input) => sendRecurringInvoiceMail(input),
    }),
);

// ── The import batches ──────────────────────────────────────────────────────────────────────────
// The batches live in the store — a local file. The list is a `read`; taking one back writes the
// store and the ledger — `local`.

define(
    'list_import_batches',
    defineCatalogAction({
        name: 'list_import_batches',
        group: 'transactions',
        description:
            'List the file imports still represented in the store, newest first: the batch id, how many transactions each brought in, which accounts it touched and the date range it covers. Read-only: nothing is written and nothing is journaled. Returns the batches as data.',
        schemaVersion: 1,
        input: z.object({}),
        effects: 'read',
        network: false,
        run: () => listImports(),
    }),
);

define(
    'undo_import_batch',
    defineCatalogAction({
        name: 'undo_import_batch',
        group: 'transactions',
        description:
            'Take back one import: remove the transactions it ADDED from the store and from the ledger. Rows it merely updated existed before and are kept. Refused for festgeschriebene periods (GoBD). Returns how many transactions were removed.',
        schemaVersion: 1,
        input: s.undoImportInput,
        effects: 'local',
        onCopy: 'live',
        run: (input) => undoImportBatch(input.batchId),
    }),
);

// ── The backups ─────────────────────────────────────────────────────────────────────────────────
// The archives live in the configured backup folder — outside the data dir, and the encrypted form
// runs a child process. So both writes are `external`. The restore replaces the whole store, so it
// is the person's alone.

define(
    'list_backups',
    defineCatalogAction({
        name: 'list_backups',
        group: 'workspace',
        description:
            'List the backups in the configured backup folder, newest first: the name, the reason, the size and whether the archive is encrypted. Read-only: nothing is written and nothing is journaled. Returns the backups as data.',
        schemaVersion: 1,
        input: s.listBackupsInput,
        effects: 'read',
        network: false,
        run: (input) => listBackups(input.root ?? configuredBackupRoot()),
    }),
);

define(
    'create_backup',
    defineCatalogAction({
        name: 'create_backup',
        group: 'workspace',
        description:
            'Back up now: the manifest, the invoices, the transaction store and the ledger go into an archive in the CONFIGURED backup folder. The folder, the retention and the archive key come from the person’s settings. With a configured key the archive is encrypted to it; `encrypt` refuses when there is none. Returns the archive’s path and what it holds.',
        schemaVersion: 2,
        input: s.createBackupInput,
        effects: 'external',
        onCopy: 'here',
        // Where the books are copied to and which old copies go is the person's call.
        agentOmittedFields: ['root', 'keep'],
        run: (input) => runConfiguredBackup(input),
    }),
);

define(
    'restore_backup',
    defineCatalogAction({
        name: 'restore_backup',
        group: 'workspace',
        description:
            'Restore a backup archive into an EMPTY data directory: the manifest, the invoices, the store and the ledger come back from the archive. The target directory must be empty — the restore writes nothing over what is there. The archive keys come from `identities`, from an identity file or from the keyring — without one of the three the restore refuses.',
        schemaVersion: 1,
        input: s.restoreBackupInput,
        personOnly: true,
        personOnlyReason:
            'It replaces the whole data directory with the content of an archive — the person’s books, their invoices and their ledger come back from a file, and nothing of the agent’s making survives.',
        effects: 'external',
        run: async (input) => {
            // The keys are NEVER invented: they come from the caller, from an identity file or from
            // the keyring. Without any of the three the restore refuses.
            const identities =
                input.identities ??
                (await loadIdentities({
                    identityFile: input.identityFile,
                    passphrase: input.passphrase,
                    keyring: input.keyring === true,
                }));
            return restoreEncryptedBackup({
                file: input.file,
                identities,
                passphrase: input.passphrase,
                dataDir: input.dataDir,
            });
        },
    }),
);

// ── The reads: the reports ───────────────────────────────────────────────────────────────────────
// A read changes NOTHING, so it is not a command: no id, no journal row, no serialization. The
// command layer validates the input and runs the action — see `reads.ts` for the why.

for (const action of listReadActions()) {
    define(action.name, action);
}

// The reads beside the reports: the approvals, the journal, the projects, the time entries, the
// configuration, the Paperless and Qonto lookups, the financing calculations, the exports —
// and the ELSTER XML builds and the ERiC checks, which live in their own module because they
// pull in the whole filing stack.

for (const action of listReadActions2()) {
    define(action.name, action);
}

for (const action of listElsterFormActions()) {
    define(action.name, action);
}

// The reads of the contact master and the contract ledger.

for (const action of listContactContractReadActions()) {
    define(action.name, action);
}

// The reads of the filing register, the deadlines and the local transaction store.

for (const action of listFilingStoreReadActions()) {
    define(action.name, action);
}

// The Paperless, Qonto and cross-system tools of an agent (issue #304, step 2c, PR 3).

for (const action of listPaperlessQontoActions()) {
    define(action.name, action);
}

// The DMS inbox and the document workflow of an agent (issue #304, step 2c, PR 4).

for (const action of listDmsDocumentActions()) {
    define(action.name, action);
}

// The invoices: the reads, the e-invoice, the double payments, the open claims — and the draft
// with the project's open hours. The writes that already had a catalog action keep it.

for (const action of listInvoiceActions()) {
    define(action.name, action);
}

// The ELSTER group: the reads beside the reports (the findings, the bookings to review, the
// refunds, the splits, the projects, the recurring costs, the master data, the cross-checks, the
// decision log, the period status) and the decisions the old one tool kept in its branches (the
// refund link, the rejected candidate, the recurring-cost decision). The four reports and the
// decisions that already had an action keep it — the tool is generated from the action.

for (const action of listElsterActions()) {
    define(action.name, action);
}

// The filing group: the snapshot list, the sign-off status and its revocation, the submission
// readiness, the web-form filing record and the zvE read. The snapshot, the lock, the sign-off and
// the submission that already had an action keep it.

for (const action of listEstIntakeActions()) {
    define(action.name, action);
}

for (const action of listFilingActions()) {
    define(action.name, action);
}

// ── The gap actions, slice 3 ──────────────────────────────────────────────────────────────────────
// The writes on the ledger, the demo seed, the config migration, the decision log, the time import,
// the invoice exports and the annexes, the pure calculations (the financing) and the tax return plan.
// See `docs/agents/command-layer.md`.

for (const action of listGapActions3()) {
    define(action.name, action);
}

// ── The gap actions, slice 3b ─────────────────────────────────────────────────────────────────────
// The gaps that reach OUT: the mailbox, the Paperless resources, the INWX invoices, the Qonto
// invoice mail, the transaction sync, the filing protocol import and the Qonto⇄Paperless match.
// A credential is never an input — the mailbox password, the INWX and the Qonto credentials live in
// the keyring or in the environment. A write that goes outward (a customer mail, a merge that
// moves documents to the trash) waits for the person's approval. A source that needs the person
// (a FinTS TAN) is reported, never waited for. See `docs/agents/command-layer.md`.

for (const action of listGapActions3b()) {
    define(action.name, action);
}

// ── The gap actions, slice 3c ─────────────────────────────────────────────────────────────────────
// The FinTS calls. The two reads answer from the last sync's data on disk; the balance, the
// transactions and the sync are a REQUEST the app executes — the TAN is answered inside one call
// and cannot be resumed, so the desktop owns it. See `docs/agents/command-layer.md`.

for (const action of listGapActions3c()) {
    define(action.name, action);
}

// ── The gap actions, slice 4 ──────────────────────────────────────────────────────────────────────
// The archive key, the keyring entries, the ERiC setup, the Kontoabfrage,
// the two calendar feeds and the recurring reminder. A secret is a field the frontend fills, never a
// prompt in the action. See `docs/agents/cli-from-catalog.md`.

for (const action of listGapActions4()) {
    define(action.name, action);
}

// The messages to the tax office (issues #158, #159).

for (const action of listTaxOfficeMessageActions()) {
    define(action.name, action);
}

// What others reported to the tax administration (issue #65).

for (const action of listPrefilledDataActions()) {
    define(action.name, action);
}

// The paired devices (ADR 0006 step 2, issue #293).

for (const action of listDeviceActions()) {
    define(action.name, action);
}

/** Every catalog action, by name — the list a caller can enumerate. */
export function listCatalogActions(): ActionDefinition[] {
    return Object.values(CATALOG).sort((a, b) => a.name.localeCompare(b.name));
}

/** The effects of every catalog action, by name — the table a reader can check. */
export const CATALOG_EFFECTS: Record<string, ActionEffects> = Object.fromEntries(
    Object.entries(CATALOG).map(([name, action]) => [name, action.effects]),
);

/**
 * Put the catalog into the registry.
 *
 * Called once by the frontend that writes through it. A catalog action that is ALREADY in the
 * registry is left alone: the MCP server registers its own actions under its tool names, and the
 * two sets do not overlap — but a second registration must not overwrite the first silently.
 */
export function registerCatalog(): void {
    for (const action of listCatalogActions()) {
        if (!getAction(action.name)) registerAction(action);
    }
}
