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
 *   - `effects` — `local` or `external`, by the SAME rule the MCP server's `TOOL_EFFECTS` uses:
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

import { assignAccount, removeEntity, updateEntity } from '../../actions/entities.ts';
import { removeConnection } from '../../actions/accounts.ts';
import { addProject, removeProject, updateProject } from '../../actions/projects.ts';
import { createInvoiceFromTime } from '../../actions/time-invoice.ts';
import {
    addTimeEntry,
    assignTimeProject,
    removeTimeEntry,
    startTracking,
    stopTracking,
    updateTimeEntry,
} from '../../actions/time.ts';
import { belegeAusMailAbrufenFuer } from '../../actions/mail-eingang.ts';
import { gioMailConnector } from '../../clients/imap/index.ts';
import { upsertKind, removeKind } from '../../actions/est-kinder.ts';
import { rememberRule } from '../../actions/classification-rules.ts';
import {
    rememberDokumentRegelFromDocument,
    saveDokumentRegeln,
    nimmDokumentRegelZurueck,
} from '../../actions/dokumentregeln.ts';
import { recordFiling } from '../../actions/filings.ts';
import { recordClassificationDecision, removeClassificationDecision } from '../../actions/classifications.ts';
import { confirmBelegDecision, undoBelegConfirmation } from '../../actions/beleg-review.ts';
import { autoLinkOffeneBelege } from '../../actions/auto-link-belege.ts';
import { linkDocumentToTransaction, unlinkDocumentFromTransaction } from '../../actions/link-candidates.ts';
import { applyProposal } from '../../actions/elster/est-intake-topics.ts';
import { storeReceipt, updateReceiptMetadata } from '../../actions/documents.ts';
import { saveOutgoingInvoiceDraft } from '../../actions/outgoing-invoices.ts';
import { reconcileRecurringInvoices } from '../../actions/recurring-invoices.ts';
import { classifyDocuments } from '../../actions/paperless/classify-documents.ts';
import { createFilingSnapshot } from '../../actions/elster/snapshots.ts';
import { signOffFiling } from '../../actions/elster/signoffs.ts';
import { submitFiling } from '../../actions/elster/submit.ts';

import { defineAction, getAction, registerAction, type ActionDefinition, type ActionEffects } from '../registry.ts';
import { resolveEntityDms } from '../../actions/link-candidates.ts';
import {
    patchEntitySection,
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
import * as s from './schemas.ts';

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
    defineAction({
        name: 'update_entity',
        description:
            'Update an entity in the manifest (the workspace registry): its display name, its tax numbers, its notes. Merges — fields you leave out are preserved. Returns the updated entity.',
        schemaVersion: 1,
        input: s.updateEntityInput,
        effects: 'local',
        run: (input) => updateEntity(input.id, input.patch, input.path ?? undefined),
    }),
);

define(
    'remove_entity',
    defineAction({
        name: 'remove_entity',
        description:
            "Remove an entity from the manifest entirely, including its accounts and its per-entity config. Irreversible: the entity's own files are not deleted.",
        schemaVersion: 1,
        input: z.object({ id: z.string().min(1), path: s.manifestPathSchema }),
        effects: 'local',
        run: (input) => removeEntity(input.id, input.path ?? undefined),
    }),
);

define(
    'assign_account',
    defineAction({
        name: 'assign_account',
        description:
            "Assign a bank account (by its key) to an entity, so the account's transactions belong to that entity. An account already assigned elsewhere is moved.",
        schemaVersion: 1,
        input: s.assignAccountInput,
        effects: 'local',
        run: (input) => assignAccount(input.key, input.entityId, input.path ?? undefined),
    }),
);

// ── The accounts: the disconnection ─────────────────────────────────────────────────────────────
// The ledger and the local store files — no network. `local`.

define(
    'remove_connection',
    defineAction({
        name: 'remove_connection',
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
    defineAction({
        name: 'mail_fetch',
        description:
            "Fetch receipts from the entity's mailbox (IMAP) and file each attachment as a receipt in the entity's DMS. Returns the documents that were found; nothing is filed when the mailbox holds no new mail.",
        schemaVersion: 1,
        input: s.mailFetchInput,
        effects: 'external',
        run: (input) => belegeAusMailAbrufenFuer(input.entityId, gioMailConnector),
    }),
);

// ── The projects ────────────────────────────────────────────────────────────────────────────────
// The project list lives in the manifest — a local file. `local`.

define(
    'add_project',
    defineAction({
        name: 'add_project',
        description:
            "Add a project to an entity's project list in the manifest. Returns the created project with its generated id.",
        schemaVersion: 1,
        input: s.projectInput,
        effects: 'local',
        run: (input) => addProject(input.entityId, input.input as never, { path: input.path ?? undefined }),
    }),
);

define(
    'update_project',
    defineAction({
        name: 'update_project',
        description:
            'Update one project of an entity by id. Merges — fields you leave out are preserved. Returns the updated project.',
        schemaVersion: 1,
        input: s.projectPatchInput,
        effects: 'local',
        run: (input) =>
            updateProject(input.entityId, input.id, input.patch as never, { path: input.path ?? undefined }),
    }),
);

define(
    'remove_project',
    defineAction({
        name: 'remove_project',
        description:
            'Remove one project from an entity by id. The invoices and time entries that reference it keep their data but lose the link.',
        schemaVersion: 1,
        input: s.removeProjectInput,
        effects: 'local',
        run: (input) => removeProject(input.entityId, input.id, { path: input.path ?? undefined }),
    }),
);

// ── The invoice from the booked hours ─────────────────────────────────────────────────────────────
// The invoice draft is written in the ledger, the time entries are consumed there too. `local`.

define(
    'create_invoice_from_time',
    defineAction({
        name: 'create_invoice_from_time',
        description:
            'Turn booked time entries into an outgoing invoice draft (the entries are marked as invoiced). Returns the draft and the ids of the consumed time entries.',
        schemaVersion: 1,
        input: s.billTimeInput,
        effects: 'local',
        run: (input) => createInvoiceFromTime(input as never),
    }),
);

// ── The time tracking ───────────────────────────────────────────────────────────────────────────
// The time entries live in the ledger. `local`.

define(
    'start_tracking',
    defineAction({
        name: 'start_tracking',
        description:
            'Start a running time entry for an entity. A new entry starts now; an already running entry is closed first. Returns the running entry.',
        schemaVersion: 1,
        input: s.startTrackingInput,
        effects: 'local',
        run: (input) => startTracking(input as never),
    }),
);

define(
    'stop_tracking',
    defineAction({
        name: 'stop_tracking',
        description: 'Stop a running time entry and write its end time. Returns the stopped entry.',
        schemaVersion: 1,
        input: s.stopTrackingInput,
        effects: 'local',
        run: (input) => stopTracking(input.entityId, input.id, input.endedAt),
    }),
);

define(
    'add_time_entry',
    defineAction({
        name: 'add_time_entry',
        description:
            'Add a time entry (the work done, its duration and its note) to an entity. Returns the created entry.',
        schemaVersion: 1,
        input: s.addTimeEntryInput,
        effects: 'local',
        run: (input) => addTimeEntry(input as never),
    }),
);

define(
    'update_time_entry',
    defineAction({
        name: 'update_time_entry',
        description:
            'Update one time entry by id. Merges — fields you leave out are preserved. Returns the updated entry.',
        schemaVersion: 1,
        input: s.updateTimeEntryInput,
        effects: 'local',
        run: (input) => updateTimeEntry(input as never),
    }),
);

define(
    'remove_time_entry',
    defineAction({
        name: 'remove_time_entry',
        description: 'Remove one time entry by id. Irreversible.',
        schemaVersion: 1,
        input: s.removeTimeEntryInput,
        effects: 'local',
        run: (input) => removeTimeEntry(input.id),
    }),
);

define(
    'assign_time_project',
    defineAction({
        name: 'assign_time_project',
        description:
            'Assign a time entry to a manifest project, or clear the assignment by passing null. Returns the updated entry.',
        schemaVersion: 1,
        input: s.assignTimeProjectInput,
        effects: 'local',
        run: (input) => assignTimeProject(input.id, input.projectId),
    }),
);

// ── The ELSTER config: the children ─────────────────────────────────────────────────────────────
// The ELSTER config is a local file. `local`.

define(
    'upsert_kind',
    defineAction({
        name: 'upsert_kind',
        description:
            "Insert or update one child (Kind) in an entity's private income-tax (ESt) config, matched by its key. Returns the updated ESt config.",
        schemaVersion: 1,
        input: s.kindInput,
        effects: 'local',
        run: (input) => upsertKind(input.entityId, input.kind),
    }),
);

define(
    'remove_kind',
    defineAction({
        name: 'remove_kind',
        description: "Remove one child (Kind) from an entity's private income-tax (ESt) config, matched by its key.",
        schemaVersion: 1,
        input: z.object({ entityId: s.entityIdSchema, key: z.string().min(1) }),
        effects: 'local',
        run: (input) => removeKind(input.entityId, input.key),
    }),
);

// ── The classification rules ───────────────────────────────────────────────────────────────────
// A local rules file — no ledger, no network. `local`.

define(
    'remember_rule',
    defineAction({
        name: 'remember_rule',
        description:
            'Remember a classification rule for an entity: a pattern on the booking text and the category it maps to. Later bookings that match the pattern are classified automatically. Returns the stored rule.',
        schemaVersion: 1,
        input: s.rememberRuleInput,
        effects: 'local',
        run: (input) => rememberRule(input.entityId, input.pattern, input.category, { ausnahmen: input.exceptions }),
    }),
);

// ── The document rules (Dokumentregeln) ─────────────────────────────────────────────────────────
// The rules themselves are a local file — `local`. The „Zurücknehmen" write touches the document
// in the DMS, which may BE Paperless: `external`.

define(
    'save_dokument_regeln',
    defineAction({
        name: 'save_dokument_regeln',
        description:
            "Replace an entity's document rules (the patterns that classify an incoming document by its content). The whole list is written as given; rules you leave out are gone.",
        schemaVersion: 1,
        input: s.saveDokumentRegelnInput,
        effects: 'local',
        run: (input) => saveDokumentRegeln(input.entityId, input.rules),
    }),
);

define(
    'remember_dokument_regel_from_document',
    defineAction({
        name: 'remember_dokument_regel_from_document',
        description:
            "Derive a document rule from one document's own text and remember it for the entity, so similar documents are classified the same way next time. Returns the stored rule.",
        schemaVersion: 1,
        input: s.documentValuesInput,
        effects: 'local',
        run: (input) => rememberDokumentRegelFromDocument(input.entityId, input.doc, input.pattern),
    }),
);

define(
    'nimm_dokument_regel_zurueck',
    defineAction({
        name: 'nimm_dokument_regel_zurueck',
        description:
            "Undo one document rule: the rule is removed and the document's own classification in the DMS is reverted to what the rule had changed. Writes to the DMS, which may be Paperless.",
        schemaVersion: 1,
        input: z.object({
            entityId: s.entityIdSchema,
            documentId: s.documentIdSchema,
        }),
        effects: 'external',
        run: (input) => nimmDokumentRegelZurueck(providerFor(input.entityId), input.entityId, input.documentId),
    }),
);

// ── The filing register ─────────────────────────────────────────────────────────────────────────
// The ledger only. `local`.

define(
    'record_filing',
    defineAction({
        name: 'record_filing',
        description:
            'Record a filed tax return in the filing register (the ledger): which return, for which year and period, was filed, when and by whom. Returns the filing row.',
        schemaVersion: 1,
        input: s.filingInput,
        effects: 'local',
        run: (input) => recordFiling(input),
    }),
);

// ── The booking decisions ────────────────────────────────────────────────────────────────────────
// The ledger only — the decision and its log entry are two rows in the same SQLite file. `local`.

define(
    'record_classification_decision',
    defineAction({
        name: 'record_classification_decision',
        description:
            'Record a manual classification decision for one transaction — the category it belongs to, plus the reasoning. Returns the decision. A transaction can hold only one decision.',
        schemaVersion: 1,
        input: s.classificationDecisionInput,
        effects: 'local',
        run: (input) => recordClassificationDecision(input as never),
    }),
);

define(
    'remove_classification_decision',
    defineAction({
        name: 'remove_classification_decision',
        description:
            'Remove the manual classification decision of one transaction, so it is classified by the rules again.',
        schemaVersion: 1,
        input: z.object({ transactionId: z.string().min(1) }),
        effects: 'local',
        run: (input) => removeClassificationDecision(input.transactionId),
    }),
);

// ── The receipt review ───────────────────────────────────────────────────────────────────────────
// The DMS may BE Paperless, and the ledger decision reads the enriched booking list — `external`.

define(
    'confirm_beleg_decision',
    defineAction({
        name: 'confirm_beleg_decision',
        description:
            "Confirm a receipt's classification decision: the receipt is accepted with the chosen category and the transaction it belongs to is updated. Reads the enriched booking list and writes to the DMS, which may be Paperless.",
        schemaVersion: 1,
        input: s.confirmBelegInput,
        effects: 'external',
        run: (input) => confirmBelegDecision(input),
    }),
);

define(
    'undo_beleg_confirmation',
    defineAction({
        name: 'undo_beleg_confirmation',
        description:
            'Undo a confirmed receipt decision: the confirmation is withdrawn and the receipt goes back into the open state it had before.',
        schemaVersion: 1,
        input: s.undoBelegInput,
        effects: 'external',
        run: (input) => undoBelegConfirmation(input),
    }),
);

define(
    'auto_link_offene_belege',
    defineAction({
        name: 'auto_link_offene_belege',
        description:
            "Match the entity's open receipts to its transactions by amount and date, and link each pair. With dryRun, the matches are only reported. Writes to the DMS, which may be Paperless.",
        schemaVersion: 1,
        input: s.autoLinkInput,
        effects: 'external',
        run: (input) => autoLinkOffeneBelege(input.entityId, input.txIds, { dryRun: input.dryRun, path: input.path }),
    }),
);

// ── The receipt ⇄ booking links ─────────────────────────────────────────────────────────────────
// The link is written in the DMS, which may BE Paperless: `external`.

define(
    'link_document_to_transaction',
    defineAction({
        name: 'link_document_to_transaction',
        description:
            'Link a receipt to a transaction: the receipt is marked as belonging to that booking. Writes to the DMS, which may be Paperless.',
        schemaVersion: 1,
        input: s.linkDocumentInput,
        effects: 'external',
        run: (input) => linkDocumentToTransaction(input.entityId, input.documentId, input.txId, { path: input.path }),
    }),
);

define(
    'unlink_document_from_transaction',
    defineAction({
        name: 'unlink_document_from_transaction',
        description:
            'Remove the link between a receipt and a transaction, so the receipt is open again. Writes to the DMS, which may be Paperless.',
        schemaVersion: 1,
        input: s.linkDocumentInput,
        effects: 'external',
        run: (input) =>
            unlinkDocumentFromTransaction(input.entityId, input.documentId, input.txId, { path: input.path }),
    }),
);

// ── The intake (the assistant's proposal) ────────────────────────────────────────────────────────
// The write is the entity's ELSTER config — a local file. `local`.

define(
    'apply_proposal',
    defineAction({
        name: 'apply_proposal',
        description:
            "Apply the assistant's intake proposal to an entity's private income-tax (ESt) config — the answers the person gave to the questions. Returns the updated ESt config.",
        schemaVersion: 1,
        input: s.applyProposalInput,
        effects: 'local',
        run: (input) => applyProposal(input.proposal as never, { entityId: input.entityId, year: input.year }),
    }),
);

// ── The receipts themselves ───────────────────────────────────────────────────────────────────────
// The DMS may BE Paperless: `external`.

define(
    'store_receipt',
    defineAction({
        name: 'store_receipt',
        description:
            "File a receipt in the entity's DMS: the bytes are stored under the given filename and, when a transaction id is given, the receipt is linked to it. Writes to the DMS, which may be Paperless.",
        schemaVersion: 1,
        input: s.storeReceiptInput,
        effects: 'external',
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
                origin: input.source as never,
            }),
    }),
);

define(
    'update_receipt_metadata',
    defineAction({
        name: 'update_receipt_metadata',
        description:
            'Update the metadata of a stored receipt — its title, its date, its tags and the values of its custom fields. Writes to the DMS, which may be Paperless.',
        schemaVersion: 1,
        input: s.updateReceiptMetadataInput,
        effects: 'external',
        run: (input) => updateReceiptMetadata(providerFor(input.entityId), input.documentId, input.patch as never),
    }),
);

// ── The invoices ────────────────────────────────────────────────────────────────────────────────
// The provider may BE Qonto: `external`.

define(
    'save_outgoing_invoice_draft',
    defineAction({
        name: 'save_outgoing_invoice_draft',
        description:
            "Save an outgoing invoice as a draft — either locally or in Qonto, depending on the entity's invoicing provider. Returns the saved draft with its id and its links.",
        schemaVersion: 1,
        input: s.outgoingInvoiceInput,
        effects: 'external',
        run: (input) =>
            saveOutgoingInvoiceDraft(input.entityId, input.input as never, input.id, input.path, input.links ?? {}),
    }),
);

// ── The recurring schedules ─────────────────────────────────────────────────────────────────────
// The provider may BE Qonto: `external`.

define(
    'reconcile_recurring_invoices',
    defineAction({
        name: 'reconcile_recurring_invoices',
        description:
            "Reconcile an entity's recurring invoice schedules: the invoices that are due are created as drafts. With dryRun, the invoices are only reported. Writes to the provider, which may be Qonto.",
        schemaVersion: 1,
        input: s.reconcileRecurringInput,
        effects: 'external',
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
    defineAction({
        name: 'classify_documents',
        description:
            "Classify the entity's documents with the AI classifier — the document type and the field values are read and written back. With dryRun, nothing is written. Needs the LLM and the DMS.",
        schemaVersion: 1,
        input: s.classifyDocumentsInput,
        effects: 'external',
        run: (input) =>
            classifyDocuments({
                documentTypeId: input.documentTypeId,
                unclassified: input.unclassified,
                onlyWrong: input.onlyWrong,
                dryRun: input.dryRun,
                limit: input.limit,
                signal: input.signal as never,
            }),
    }),
);

// ── The filings ─────────────────────────────────────────────────────────────────────────────────
// A snapshot may read Paperless, a submission talks to ERiC (a native library — a process): `external`.

define(
    'create_filing_snapshot',
    defineAction({
        name: 'create_filing_snapshot',
        description:
            'Create a filing snapshot: the tax return is rendered and frozen so it can be signed and submitted later. May read Paperless. Returns the snapshot with its id.',
        schemaVersion: 1,
        input: s.createSnapshotInput,
        effects: 'external',
        run: (input) =>
            createFilingSnapshot(input.entity, input.year, input.formType, {
                quarter: input.quarter,
                month: input.month,
                berichtigt: input.berichtigt,
            }),
    }),
);

define(
    'sign_off_filing',
    defineAction({
        name: 'sign_off_filing',
        description:
            'Sign off a filing snapshot — the person signs for the prepared return with a note. May read Paperless. Returns the sign-off.',
        schemaVersion: 1,
        input: s.signOffInput,
        effects: 'external',
        run: (input) =>
            signOffFiling({
                entity: input.entity,
                year: input.year,
                formType: input.formType,
                period: input.period,
                snapshotId: input.snapshotId,
                signedBy: input.signedBy,
                note: input.note,
            }),
    }),
);

define(
    'submit_filing',
    defineAction({
        name: 'submit_filing',
        description:
            "Submit a filing to ELSTER through ERiC, in the test or the live mode. The PIN is passed in and never stored. Returns the submission's result.",
        schemaVersion: 1,
        input: s.submitFilingInput,
        effects: 'external',
        run: (input) =>
            submitFiling({
                entity: input.entity,
                year: input.year,
                formType: input.formType,
                period: input.period,
                mode: input.mode,
                keystorePath: input.keystorePath,
                pin: input.pin,
                snapshotId: input.snapshotId,
                allowLive: input.allowLive,
                isCorrection: input.isCorrection,
                submittedBy: input.submittedBy,
            }),
    }),
);

// ── The manifest (the config file) ────────────────────────────────────────────────────────────────
// The manifest is a local file — no network, no process. `local`.

define(
    'save_app_settings',
    defineAction({
        name: 'save_app_settings',
        description:
            "Save the app settings (the assistant's autonomy, the MCP groups, the sync intervals) into the manifest's app section. The whole section is written as given.",
        schemaVersion: 1,
        input: s.appSettingsInput,
        effects: 'local',
        run: (input) => saveAppSettings(input.settings as never, input.path),
    }),
);

define(
    'save_elster_tax_number',
    defineAction({
        name: 'save_elster_tax_number',
        description:
            "Save an entity's tax number (Steuernummer) — the field every filing is keyed by. Returns the updated ELSTER config.",
        schemaVersion: 1,
        input: s.elsterTaxNumberInput,
        effects: 'local',
        run: (input) => saveElsterTaxNumber(input.entityId, input.taxNumber, input.path),
    }),
);

define(
    'save_elster_betrieb',
    defineAction({
        name: 'save_elster_betrieb',
        description:
            "Save an entity's business details (the Stammdaten block: name, address, kind of business) into its ELSTER config. Returns the updated ELSTER config.",
        schemaVersion: 1,
        input: s.elsterBetriebInput,
        effects: 'local',
        run: (input) => saveElsterBetrieb(input.entityId, input.betrieb as never, input.path),
    }),
);

define(
    'save_elster_uste',
    defineAction({
        name: 'save_elster_uste',
        description:
            "Save an entity's VAT year-end figures — the sum of the prepaid VAT — into its ELSTER config. Returns the updated ELSTER config.",
        schemaVersion: 1,
        input: s.elsterUsteInput,
        effects: 'local',
        run: (input) => saveElsterUste(input.entityId, input.uste, input.path),
    }),
);

define(
    'save_elster_flags',
    defineAction({
        name: 'save_elster_flags',
        description:
            "Save a subset of an entity's filing flags (the test mode, the taxation basis, the VAT exemptions and deadlines) into its ELSTER config. Merges — flags you leave out are preserved. Returns the updated ELSTER config.",
        schemaVersion: 1,
        input: s.elsterFlagsInput,
        effects: 'local',
        run: (input) => saveElsterFlags(input.entityId, input.flags, input.path),
    }),
);

define(
    'patch_entity_section',
    defineAction({
        name: 'patch_entity_section',
        description:
            "Apply a JSON merge patch to one entity's raw manifest section ('elster' or 'est'): null deletes a key, an object merges deeply, everything else replaces. The write is atomic — a rejected patch leaves the file untouched. Returns the updated section.",
        schemaVersion: 1,
        input: s.entitySectionPatchInput,
        effects: 'local',
        run: (input) => {
            patchEntitySection(input.entityId, input.section, input.patch, input.path);
            return input.section === 'elster'
                ? resolveEntityElster(input.entityId, input.path)
                : resolveEntityEst(input.entityId, input.path);
        },
    }),
);

define(
    'save_entity_country',
    defineAction({
        name: 'save_entity_country',
        description:
            "Save an entity's country and the tax module it implies. The values that equal the defaults are not stored. Returns the updated entity.",
        schemaVersion: 1,
        input: s.entityCountryInput,
        effects: 'local',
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
    defineAction({
        name: 'save_entity_dms',
        description:
            "Save an entity's document management settings — the provider (the built-in store or Paperless) and, for Paperless, its URL and token. The token is write-only: an empty value keeps the stored one.",
        schemaVersion: 1,
        input: s.entityDmsInput,
        effects: 'local',
        run: (input) => saveEntityDms(input.entityId, input.update, input.path),
    }),
);

define(
    'save_entity_invoicing',
    defineAction({
        name: 'save_entity_invoicing',
        description:
            "Save an entity's outgoing-invoicing settings — the provider (Qonto or the own numbering), the IBAN, the payment terms, the letter templates and the mail account. Merges — fields you leave out are preserved.",
        schemaVersion: 1,
        input: s.entityInvoicingInput,
        effects: 'local',
        run: (input) => saveEntityInvoicing(input.entityId, input.update as never, input.path),
    }),
);

define(
    'save_est_person',
    defineAction({
        name: 'save_est_person',
        description:
            "Save a patch to an entity's private income-tax (ESt) person block — the name, the birth data, the reliefs. Returns the updated ESt config.",
        schemaVersion: 1,
        input: s.estPersonInput,
        effects: 'local',
        run: (input) => updateEstPerson(input.entityId, input.patch as never, input.path),
    }),
);

define(
    'save_est_jahr',
    defineAction({
        name: 'save_est_jahr',
        description:
            "Insert or update one year of an entity's private income-tax (ESt) rows — the wages and the withholding certificates of that year. Returns the updated ESt config.",
        schemaVersion: 1,
        input: s.estJahrInput,
        effects: 'local',
        run: (input) => upsertEstJahr(input.entityId, input.jahr, input.patch as never, input.path),
    }),
);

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
