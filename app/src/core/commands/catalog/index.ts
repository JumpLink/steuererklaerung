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
import { upsertKind, removeKind } from '../../actions/est-kinder.ts';
import { rememberRule } from '../../actions/classification-rules.ts';
import {
    rememberDokumentRegelFromDocument,
    saveDokumentRegeln,
    nimmDokumentRegelZurueck,
} from '../../actions/dokumentregeln.ts';
import { recordFiling } from '../../actions/filings.ts';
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
        schemaVersion: 1,
        input: s.assignAccountInput,
        effects: 'local',
        run: (input) => assignAccount(input.key, input.entityId, input.path ?? undefined),
    }),
);

// ── The ELSTER config: the children ─────────────────────────────────────────────────────────────
// The ELSTER config is a local file. `local`.

define(
    'upsert_kind',
    defineAction({
        name: 'upsert_kind',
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
        schemaVersion: 1,
        input: s.filingInput,
        effects: 'local',
        run: (input) => recordFiling(input),
    }),
);

// ── The receipt review ───────────────────────────────────────────────────────────────────────────
// The DMS may BE Paperless, and the ledger decision reads the enriched booking list — `external`.

define(
    'confirm_beleg_decision',
    defineAction({
        name: 'confirm_beleg_decision',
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
        schemaVersion: 1,
        input: s.classifyDocumentsInput,
        effects: 'external',
        run: (input) =>
            classifyDocuments({
                entityId: input.entityId,
                documentIds: input.documentIds,
                limit: input.limit,
                signal: input.signal as never,
            } as never),
    }),
);

// ── The filings ─────────────────────────────────────────────────────────────────────────────────
// A snapshot may read Paperless, a submission talks to ERiC (a native library — a process): `external`.

define(
    'create_filing_snapshot',
    defineAction({
        name: 'create_filing_snapshot',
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
