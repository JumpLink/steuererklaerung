/**
 * The coverage table: what the MCP server already does of the catalog (ADR 0006 step 1d-mcp).
 *
 * The catalog (`src/core/commands/catalog/`) is the ONE list of the core writes: 93 named,
 * versioned actions with a zod input, a description for an agent and an `effects` classification.
 * The MCP server has its own hand-written tools. Until now the two lists knew nothing of each
 * other, and nothing said which core write a tool stood for.
 *
 * Every catalog action is in EXACTLY ONE state:
 *
 *   - `covered: '<tool name>'` — a hand-written tool already does this write. The tool stays the
 *     one an agent calls. A tool that does the write with FEWER capabilities is still `covered` —
 *     the comment says what is missing, so the gap is visible and not forgotten.
 *   - `generated` — no tool does this write yet, so the server exposes the catalog action AS a
 *     tool, named exactly like the action. The tool's schema is the action's zod shape, its
 *     description is the action's description, and its handler runs the action.
 *   - `exempt: '<reason>'` — the action is deliberately NOT exposed. Two reasons are mandatory:
 *
 *     1. **A secret in the input.** The action's schema has a field whose name ends in `pin`,
 *        `password`, `passwort`, `secret`, `token`, `apiKey`/`api_key` or `secretKey`/`secret_key`
 *        (the same rule `redactSecrets` uses, at any depth). Such an action is a credential's
 *        path through an agent: the field would end up in the model provider's request. The check
 *        is DERIVED from the schema, not written by hand, so a new secret field is caught when it
 *        appears.
 *     2. **A way around ADR 0008.** The approval-gated tools and the withheld tools exist because
 *        an agent must not decide them alone. A catalog twin of one of them would be a second,
 *        ungated door to the same write — so it is either `covered` by that very tool or `exempt`.
 *
 * The table is DATA, not logic: one entry per catalog action, nothing derived at runtime. Tests
 * assert that every catalog action appears exactly once, that every `covered` name is a registered
 * tool, and that neither mandatory exemption is violated.
 */

import { CATALOG, listCatalogActions } from '../../core/commands/catalog/index.ts';
import { isTwinOf, secretFieldsOf, SECRET_FIELD } from '../../core/commands/catalog/risks.ts';
import { APPROVAL_TOOLS, WITHHELD_TOOLS } from '../../core/actions/assistant/write-tiers.ts';

/**
 * The field names whose value is a secret — the same rule `redactSecrets` applies to the
 * journal's input. Matched at any depth, in camelCase and snake_case alike.
 */
export { SECRET_FIELD };

/** One catalog action's state. */
export type CatalogCoverage =
    | {
          state: 'covered';
          /** The hand-written tool that does this write. */
          tool: string;
          /** What the tool cannot do, when it cannot do everything. */
          missing?: string;
      }
    | { state: 'generated' }
    | { state: 'exempt'; reason: string };

/**
 * The coverage table: one entry per catalog action.
 *
 * The keys are the catalog's names. A test asserts that this table and the catalog have the same
 * names — no action may be forgotten, and no entry may point at nothing.
 */
export const CATALOG_COVERAGE: Record<string, CatalogCoverage> = {
    // ── The manifest: the entities and their accounts ───────────────────────────────────────
    update_entity: { state: 'generated' },
    remove_entity: { state: 'generated' },
    assign_account: { state: 'generated' },

    // ── The accounts ────────────────────────────────────────────────────────────────────────
    remove_connection: { state: 'generated' },

    // ── The receipts from mail ──────────────────────────────────────────────────────────────
    // `belege_mail_abrufen` calls the same belegeAusMailAbrufenFuer and takes the same `dry_run`.
    mail_fetch: { state: 'covered', tool: 'belege_mail_abrufen' },

    // ── The projects ────────────────────────────────────────────────────────────────────────
    add_project: { state: 'generated' },
    update_project: { state: 'generated' },
    remove_project: { state: 'generated' },
    // `projekt_zuordnen` calls weiseProjektZu — the same core function the catalog wraps, and it
    // can also take the assignment back and remember a rule along with it.
    set_project_assignment: { state: 'covered', tool: 'projekt_zuordnen' },
    remember_project_rule: { state: 'generated' },
    remove_project_rule: { state: 'generated' },

    // ── The invoice from the booked hours ────────────────────────────────────────────────────
    create_invoice_from_time: { state: 'generated' },

    // ── The time tracking ───────────────────────────────────────────────────────────────────
    start_tracking: { state: 'generated' },
    stop_tracking: { state: 'generated' },
    add_time_entry: { state: 'generated' },
    update_time_entry: { state: 'generated' },
    remove_time_entry: { state: 'generated' },
    assign_time_project: { state: 'generated' },

    // ── The ELSTER config: the children ──────────────────────────────────────────────────────
    upsert_kind: { state: 'generated' },
    remove_kind: { state: 'generated' },

    // ── The classification rules ────────────────────────────────────────────────────────────
    remember_rule: { state: 'generated' },
    save_needle_list: { state: 'generated' },
    save_aufwand_regeln: { state: 'generated' },

    // ── The document rules (Dokumentregeln) ─────────────────────────────────────────────────
    save_dokument_regeln: { state: 'generated' },
    remember_dokument_regel_from_document: { state: 'generated' },
    nimm_dokument_regel_zurueck: { state: 'generated' },

    // ── The filing register ─────────────────────────────────────────────────────────────────
    // `record_filing` calls the same recordFiling — the catalog adds the schema version and the
    // same fields.
    record_filing: { state: 'covered', tool: 'record_filing' },

    // ── The booking decisions ───────────────────────────────────────────────────────────────
    // `record_classification` calls the same recordClassificationDecision.
    record_classification_decision: { state: 'covered', tool: 'record_classification' },
    remove_classification_decision: { state: 'generated' },
    // The tool `dms_match_payment` confirms the receipt's payment — a different core function
    // than confirmBelegDecision (which also updates the transaction's category). Not the same
    // write, so the catalog action is generated.
    confirm_beleg_decision: { state: 'generated' },
    undo_beleg_confirmation: { state: 'generated' },
    auto_link_offene_belege: { state: 'generated' },

    // ── The receipt ⇄ booking links ─────────────────────────────────────────────────────────
    link_document_to_transaction: { state: 'generated' },
    unlink_document_from_transaction: { state: 'generated' },

    // ── The intake (the assistant's proposal) ───────────────────────────────────────────────
    apply_proposal: { state: 'generated' },

    // ── The receipts themselves ─────────────────────────────────────────────────────────────
    // `paperless_upload_document` uploads a file to Paperless only; the catalog action stores a
    // receipt in the entity's DMS (which may be the built-in store) and can link it to a
    // transaction. The tool does NOT do that — so the catalog action is generated.
    store_receipt: { state: 'generated' },
    // `paperless_update_document` writes Paperless' custom fields; the catalog action updates the
    // DMS-agnostic metadata (title, date, tags, values). Not the same write.
    update_receipt_metadata: { state: 'generated' },

    // ── The invoices ────────────────────────────────────────────────────────────────────────
    // `invoices_create_draft` calls the same saveOutgoingInvoiceDraft.
    save_outgoing_invoice_draft: { state: 'covered', tool: 'invoices_create_draft' },
    reconcile_recurring_invoices: { state: 'generated' },

    // ── The AI classification of the documents ──────────────────────────────────────────────
    classify_documents: { state: 'generated' },

    // ── The contracts ───────────────────────────────────────────────────────────────────────
    // `contracts_save` calls the same saveContractRecord.
    save_contract: { state: 'covered', tool: 'contracts_save' },
    // `contracts_archive` calls the same archiveContractRecord.
    archive_contract: { state: 'covered', tool: 'contracts_archive' },
    // `contracts_link_transaction` calls the same decideContractTransaction.
    decide_contract_transaction: { state: 'covered', tool: 'contracts_link_transaction' },
    // `contracts_link_document` calls the same linkContractDocument.
    link_contract_document: { state: 'covered', tool: 'contracts_link_document' },

    // ── The document metadata review ────────────────────────────────────────────────────────
    review_document_metadata: { state: 'generated' },

    // ── The filings ─────────────────────────────────────────────────────────────────────────
    // `create_filing_snapshot` calls the same createFilingSnapshot.
    create_filing_snapshot: { state: 'covered', tool: 'create_filing_snapshot' },
    // A twin of the WITHHELD tool `sign_off_filing`: it would be a second, ungated door to the
    // person's own confirmation of a return. Exempt — the withheld tool is the only way.
    sign_off_filing: {
        state: 'exempt',
        reason: 'Twin of the withheld tool `sign_off_filing` (ADR 0008): the assistant must ask for the sign-off through `request_submission`, whose dialog signs off and sends in one step.',
    },
    // A twin of the WITHHELD tool `submit_filing` — and its input carries the keystore PIN.
    submit_filing: {
        state: 'exempt',
        reason: 'Twin of the withheld tool `submit_filing` (ADR 0008) and its input carries the keystore PIN: an agent that sees the field asks the person for the PIN in the chat, and the PIN goes to the model provider.',
    },

    // ── The manifest (the config file) ──────────────────────────────────────────────────────
    save_app_settings: { state: 'generated' },
    save_elster_tax_number: { state: 'generated' },
    save_elster_betrieb: { state: 'generated' },
    save_elster_uste: { state: 'generated' },
    save_elster_flags: { state: 'generated' },
    patch_entity_section: { state: 'generated' },
    save_entity_country: { state: 'generated' },
    // The DMS config carries the Paperless token (`paperlessToken`) — a secret by name.
    save_entity_dms: {
        state: 'exempt',
        reason: 'The input carries the Paperless API token (`paperlessToken`) — a secret by name, so it must not travel through an agent.',
    },
    save_entity_invoicing: { state: 'generated' },
    save_est_person: { state: 'generated' },
    save_est_jahr: { state: 'generated' },

    // ── The contacts ────────────────────────────────────────────────────────────────────────
    // `save_contact` calls the same saveContact.
    save_contact: { state: 'covered', tool: 'save_contact' },
    // `remove_contact` calls the same removeContact.
    remove_contact: { state: 'covered', tool: 'remove_contact' },
    import_contacts: { state: 'generated' },

    // ── The outgoing invoices ───────────────────────────────────────────────────────────────
    // `invoices_finalize` calls the same finalizeOutgoingInvoice.
    finalize_outgoing_invoice: { state: 'covered', tool: 'invoices_finalize' },
    // `invoices_delete_draft` calls the same deleteOutgoingInvoiceDraft.
    delete_outgoing_invoice_draft: { state: 'covered', tool: 'invoices_delete_draft' },
    // `invoices_mark_paid` calls the same markOutgoingInvoicePaid.
    mark_outgoing_invoice_paid: { state: 'covered', tool: 'invoices_mark_paid' },
    // `invoices_cancel` calls the same cancelOutgoingInvoice — and it is an APPROVAL tool
    // (ADR 0008), so it must stay behind the person's decision.
    cancel_outgoing_invoice: { state: 'covered', tool: 'invoices_cancel' },

    // ── The invoice's project ───────────────────────────────────────────────────────────────
    // `invoices_project_set` calls setRechnungProjekt and clearRechnungProjekt — the two
    // catalog actions together, in one tool.
    set_invoice_project: { state: 'covered', tool: 'invoices_project_set' },
    clear_invoice_project: { state: 'covered', tool: 'invoices_project_set' },

    // ── The recurring schedules ─────────────────────────────────────────────────────────────
    save_schedule: { state: 'generated' },
    create_recurring_invoice_draft: { state: 'generated' },

    // ── The privacy acknowledgement ─────────────────────────────────────────────────────────
    acknowledge_privacy: { state: 'generated' },

    // ── The assistant's approval requests ───────────────────────────────────────────────────
    decide_approval_request: { state: 'generated' },

    // ── The setup of a new entity ───────────────────────────────────────────────────────────
    apply_entity_setup: { state: 'generated' },

    // ── The account connections ─────────────────────────────────────────────────────────────
    import_account_file: { state: 'generated' },
    import_bmf_rates: { state: 'generated' },

    // ── The user's own settings ─────────────────────────────────────────────────────────────
    patch_user_settings: { state: 'generated' },

    // ── The credentials — secret by name ────────────────────────────────────────────────────
    connect_qonto: {
        state: 'exempt',
        reason: 'The input carries the Qonto secret key (`secretKey`) — a secret by name, so it must not travel through an agent.',
    },
    connect_fints: {
        state: 'exempt',
        reason: 'The input carries the FinTS PIN (`pin`) — a secret by name, so it must not travel through an agent.',
    },

    // ── The findings, the reviews and the reminders ─────────────────────────────────────────
    // `hinweise_ok` marks the CURRENT finding of a Hinweis as checked — the same core write as
    // markHinweisOk, but the catalog action recomputes the finding first and stores the
    // fingerprint of the one that was on screen.
    mark_hint_done: { state: 'covered', tool: 'hinweise_ok' },
    // `buchung_bestaetigen` confirms a booking's category — the same core write as
    // confirmClassification, but the catalog action refuses a booking that was rebooked by hand.
    confirm_classification: { state: 'covered', tool: 'buchung_bestaetigen' },
    resolve_refund: { state: 'generated' },
    unassign_project: { state: 'generated' },
    draft_reminder: { state: 'generated' },
    // `forderungen_mahnung_versandt` calls the same markiereMahnungVersandt.
    mark_reminder_sent: { state: 'covered', tool: 'forderungen_mahnung_versandt' },
    // `buchung_aufteilen` splits a booking — the same core write as speichereAufteilung, but the
    // catalog action has the `despiteFiling` switch and the decidedBy marker.
    save_split: { state: 'covered', tool: 'buchung_aufteilen' },
    unassign_split: { state: 'covered', tool: 'buchung_aufteilen' },
    assign_project: { state: 'covered', tool: 'projekt_zuordnen' },

    // ── The ERiC runtime and the submitter ──────────────────────────────────────────────────
    save_eric_home: { state: 'generated' },
    save_keystore_path: { state: 'generated' },
    save_elster_submitter: { state: 'generated' },

    // ── The support prompt ──────────────────────────────────────────────────────────────────
    claim_support_prompt: { state: 'generated' },

    // ── The invoice mail history ────────────────────────────────────────────────────────────
    record_invoice_mail_attempt: { state: 'generated' },
    record_invoice_sent: { state: 'generated' },
};

/** The catalog actions whose input carries a secret. */
export function secretBearingActions(): string[] {
    return listCatalogActions()
        .map((a) => a.name)
        .filter((name) => secretFieldsOf(name).length > 0)
        .sort();
}

/** The catalog actions that are exposed as a generated tool, by name. */
export function generatedActions(): string[] {
    return Object.entries(CATALOG_COVERAGE)
        .filter(([, coverage]) => coverage.state === 'generated')
        .map(([name]) => name)
        .sort();
}

/** The catalog actions a hand-written tool already covers, by name. */
export function coveredActions(): string[] {
    return Object.entries(CATALOG_COVERAGE)
        .filter(([, coverage]) => coverage.state === 'covered')
        .map(([name]) => name)
        .sort();
}

/** The catalog actions that are deliberately not exposed, by name. */
export function exemptActions(): string[] {
    return Object.entries(CATALOG_COVERAGE)
        .filter(([, coverage]) => coverage.state === 'exempt')
        .map(([name]) => name)
        .sort();
}

/**
 * The approval-gated and withheld tools a catalog action is a TWIN of — a second door to the
 * same write, which would let an agent decide alone what ADR 0008 reserves for the person.
 *
 * A twin says the same thing as the gated tool, in the naming style of its own list: the catalog
 * names a write after the VERB (`cancel_outgoing_invoice`), the MCP tools after the OBJECT
 * (`invoices_cancel`). So a twin is an action whose name is the tool's name, or whose verb is the
 * tool's verb: `cancel_outgoing_invoice` is a twin of `invoices_cancel`, `submit_filing` is a twin
 * of `submit_filing`.
 *
 * Only a CATALOG action can have a twin — a name that is not in the catalog is not an action at
 * all, so the answer for it is the empty list.
 */
export function twinsOf(actionName: string): string[] {
    if (!CATALOG[actionName]) return [];
    return [...APPROVAL_TOOLS, ...WITHHELD_TOOLS].filter((tool) => isTwinOf(actionName, [tool]));
}

/**
 * Whether an action may be exposed as a generated tool.
 *
 * Two things forbid it: a secret in the input, and a twin of an approval-gated or withheld tool.
 * The check is derived, so a new catalog action cannot slip past it.
 */
export function mayBeGenerated(actionName: string): boolean {
    const coverage = CATALOG_COVERAGE[actionName];
    if (!coverage || coverage.state !== 'generated') return false;
    if (secretFieldsOf(actionName).length > 0) return false;
    return twinsOf(actionName).length === 0;
}

/**
 * The catalog action a GENERATED tool runs — or `null` when the name is not one.
 *
 * The command layer asks this for every write tool it wraps. For a generated tool the answer is
 * the catalog action, so the command the journal records IS the catalog action: its name, its
 * schema version, its input schema, its description and its `effects`. For a hand-written tool
 * the answer is `null` — the command layer builds its own action, as it always did.
 */
export function generatedCatalogAction(actionName: string) {
    if (!mayBeGenerated(actionName)) return null;
    return CATALOG[actionName] ?? null;
}
