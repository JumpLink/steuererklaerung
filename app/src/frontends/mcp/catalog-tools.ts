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
 *   - `exempt: '<reason>'` — the action is deliberately NOT exposed. Three reasons are mandatory:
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
 *     3. **A person-only write.** The action changes what the assistant or any agent may do,
 *        records the person's own consent, changes where the data or the backups go, or signs and
 *        submits. Only the person may run it — an agent that may change the gate governs itself,
 *        and an agent that may move the backup recipient holds the key to the data. The flag is
 *        the action's own (`personOnly`), and the check is DERIVED from it, like the two above.
 *
 * The table is DATA, not logic: one entry per catalog action, nothing derived at runtime. Tests
 * assert that every catalog action appears exactly once, that every `covered` name is a registered
 * tool, and that none of the three mandatory exemptions is violated.
 */

import { CATALOG, listCatalogActions } from '../../core/commands/catalog/index.ts';
import {
    isPersonOnly,
    isTwinOf,
    personOnlyReasonOf,
    secretFieldsOf,
    SECRET_FIELD,
} from '../../core/commands/catalog/risks.ts';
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
    mail_fetch: { state: 'generated' },

    // ── The projects ────────────────────────────────────────────────────────────────────────
    add_project: { state: 'generated' },
    update_project: { state: 'generated' },
    remove_project: { state: 'generated' },
    // The project assignment calls weiseProjektZu — the same core function the catalog wraps, and
    // it can also take the assignment back and remember a rule along with it.
    set_project_assignment: { state: 'generated' },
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
    save_document_rules: { state: 'generated' },
    remember_document_rule_from_document: { state: 'generated' },
    undo_document_rule: { state: 'generated' },

    // ── The filing register ─────────────────────────────────────────────────────────────────
    record_filing: { state: 'generated' },
    remove_filing: { state: 'generated' },
    attach_filing_document: { state: 'generated' },
    detach_filing_document: { state: 'generated' },
    // The reads: the same core functions the CLI's `filing`, `fristen`, `reconcile` and
    // `transactions` commands call.
    list_filings: { state: 'generated' },
    list_filing_documents: { state: 'generated' },
    list_open_items: { state: 'generated' },
    list_upcoming_deadlines: { state: 'generated' },
    list_open_tax_payments: { state: 'generated' },
    // ── The local transaction store ─────────────────────────────────────────────────────────
    match_document_to_store_transaction: { state: 'generated' },
    get_store_reconciliation_status: { state: 'generated' },
    suggest_link_candidates: { state: 'generated' },
    search_transactions: { state: 'generated' },
    summarize_transactions: { state: 'generated' },

    // ── The DMS inbox and the document workflow ─────────────────────────────────────────────
    list_dms_inbox: { state: 'generated' },
    list_dms_document_types: { state: 'generated' },
    list_dms_correspondents: { state: 'generated' },
    list_dms_tags: { state: 'generated' },
    get_dms_document: { state: 'generated' },
    propose_document_metadata: { state: 'generated' },
    apply_document_metadata: { state: 'generated' },
    set_payment_status: { state: 'generated' },
    match_payment: { state: 'generated' },
    plan_reconcile_open_items: { state: 'generated' },
    apply_reconcile_open_items: { state: 'generated' },
    plan_fints_statements: { state: 'generated' },
    apply_fints_statements: { state: 'generated' },
    link_documents: { state: 'generated' },
    generate_sepa_qr: { state: 'generated' },
    list_document_rules: { state: 'generated' },
    get_document_origin: { state: 'generated' },
    add_document_rule: { state: 'generated' },
    remove_document_rule: { state: 'generated' },

    // ── Paperless, Qonto and across the two ─────────────────────────────────────────────────
    search_paperless_documents: { state: 'generated' },
    get_paperless_document: { state: 'generated' },
    get_paperless_processing_status: { state: 'generated' },
    update_paperless_document: { state: 'generated' },
    upload_paperless_document: { state: 'generated' },
    create_paperless_correspondent: { state: 'generated' },
    search_qonto_transactions: { state: 'generated' },
    get_qonto_transaction: { state: 'generated' },
    create_outgoing_invoice_draft: { state: 'generated' },
    finalize_qonto_invoice: { state: 'generated' },
    match_transaction_to_document: { state: 'generated' },
    push_document_to_qonto: { state: 'generated' },
    get_reconciliation_status: { state: 'generated' },

    // ── The booking decisions ───────────────────────────────────────────────────────────────
    // The classification decision calls the same recordClassificationDecision.
    record_classification_decision: { state: 'generated' },
    remove_classification_decision: { state: 'generated' },
    // `match_payment` only READS the candidates and `set_payment_status` writes the status — a
    // different core function than confirmBelegDecision (which also updates the transaction's
    // category). Not the same write.
    confirm_beleg_decision: { state: 'generated' },
    undo_beleg_confirmation: { state: 'generated' },
    auto_link_offene_belege: { state: 'generated' },

    // ── The receipt ⇄ booking links ─────────────────────────────────────────────────────────
    link_document_to_transaction: { state: 'generated' },
    unlink_document_from_transaction: { state: 'generated' },

    // ── The intake (the assistant's proposal) ───────────────────────────────────────────────
    apply_proposal: { state: 'generated' },

    // ── The receipts themselves ─────────────────────────────────────────────────────────────
    // `upload_paperless_document` uploads a file to Paperless only; this action stores a
    // receipt in the entity's DMS (which may be the built-in store) and can link it to a
    // transaction — a different write.
    store_receipt: { state: 'generated' },
    // `update_paperless_document` writes Paperless' custom fields and `apply_document_metadata`
    // writes a reviewed proposal with the KI-Hinweis; this action patches the DMS-agnostic
    // metadata (title, date, tags, values) as given. Not the same write.
    update_receipt_metadata: { state: 'generated' },

    // ── The invoices ────────────────────────────────────────────────────────────────────────
    // The draft, with the project's open hours: the action is the only path.
    save_outgoing_invoice_draft: { state: 'generated' },
    reconcile_recurring_invoices: { state: 'generated' },

    // ── The reads of the invoices (PR 5) ────────────────────────────────────────────────────
    // The reads that were hand-written tools: the e-invoice, the back-end's capabilities, the
    // invoice list and detail, the payment candidates, the double payments, the invoice's
    // project and the open claims.
    read_e_invoice: { state: 'generated' },
    get_invoice_capabilities: { state: 'generated' },
    list_outgoing_invoices: { state: 'generated' },
    get_outgoing_invoice: { state: 'generated' },
    suggest_paid_invoices: { state: 'generated' },
    list_duplicate_payments: { state: 'generated' },
    get_invoice_project: { state: 'generated' },
    list_receivables: { state: 'generated' },
    // The decision around a suspicious credit — a write that moves money state, so it stays
    // autonomous (the person's control is the confirm-writes level and the audit trail).
    decide_duplicate_payment: { state: 'generated' },

    // ── The AI classification of the documents ──────────────────────────────────────────────
    classify_documents: { state: 'generated' },

    // ── The contracts ───────────────────────────────────────────────────────────────────────
    save_contract: { state: 'generated' },
    archive_contract: { state: 'generated' },
    decide_contract_transaction: { state: 'generated' },
    link_contract_document: { state: 'generated' },
    // The reads of the ledger: the same core functions the CLI's `contracts` command calls.
    list_contracts: { state: 'generated' },
    get_contract: { state: 'generated' },
    match_contract: { state: 'generated' },
    suggest_contract_from_document: { state: 'generated' },
    list_contract_deadlines: { state: 'generated' },

    // ── The document metadata review ────────────────────────────────────────────────────────
    review_document_metadata: { state: 'generated' },

    // ── The filings ─────────────────────────────────────────────────────────────────────────
    // `create_filing_snapshot` calls the same createFilingSnapshot.
    create_filing_snapshot: { state: 'covered', tool: 'create_filing_snapshot' },
    // `elster_lock_period` calls the same lockLedgerPeriod. The action carries the APPROVAL flag
    // itself, so it keeps the person's decision whichever name it is exposed under.
    lock_period: { state: 'covered', tool: 'elster_lock_period' },
    // A twin of the WITHHELD tool `sign_off_filing`: it would be a second, ungated door to the
    // person's own confirmation of a return. Exempt — the withheld tool is the only way.
    // Person-only (d) besides: the sign-off is the person's declaration.
    sign_off_filing: {
        state: 'exempt',
        reason: 'Twin of the withheld tool `sign_off_filing` (ADR 0008): the assistant must ask for the sign-off through `request_submission`, whose dialog signs off and sends in one step. Person-only (d) besides: the sign-off is the person’s declaration.',
    },
    // A twin of the WITHHELD tool `submit_filing` — and its input carries the keystore PIN.
    // Person-only (d) besides: the submission is the person's.
    submit_filing: {
        state: 'exempt',
        reason: 'Twin of the withheld tool `submit_filing` (ADR 0008) and its input carries the keystore PIN: an agent that sees the field asks the person for the PIN in the chat, and the PIN goes to the model provider. Person-only (d) besides: the submission is the person’s.',
    },

    // ── The manifest (the config file) ──────────────────────────────────────────────────────
    // Person-only (a): it writes the autonomy level and the MCP groups — the settings that decide
    // what the assistant may do. An agent that may change them governs itself.
    save_app_settings: {
        state: 'exempt',
        reason: 'Person-only (a): it writes the assistant autonomy level and the MCP groups — an agent that may change them governs itself.',
    },
    save_elster_tax_number: { state: 'generated' },
    save_elster_betrieb: { state: 'generated' },
    save_elster_uste: { state: 'generated' },
    save_elster_flags: { state: 'generated' },
    // Person-only (c): the raw elster/est section can hold the endpoints and the keys of the
    // filing — where the data goes and what seals it.
    patch_entity_section: {
        state: 'exempt',
        reason: 'Person-only (c): the raw elster/est section can hold the endpoints and the keys of the filing.',
    },
    save_entity_country: { state: 'generated' },
    // The DMS config carries the Paperless token (`paperlessToken`) — a secret by name — and it
    // sets the endpoint the documents go to (person-only, c).
    save_entity_dms: {
        state: 'exempt',
        reason: 'The input carries the Paperless API token (`paperlessToken`) — a secret by name, so it must not travel through an agent. Person-only (c) besides: it sets the DMS endpoint the documents go to.',
    },
    // Person-only (c): the mail account the outgoing invoices go out through — where the
    // documents and the payment data are sent.
    save_entity_invoicing: {
        state: 'exempt',
        reason: 'Person-only (c): it sets the mail account the outgoing invoices go out through — where the documents and the payment data are sent.',
    },
    save_est_person: { state: 'generated' },
    save_est_jahr: { state: 'generated' },

    // ── The contacts ────────────────────────────────────────────────────────────────────────
    save_contact: { state: 'generated' },
    remove_contact: { state: 'generated' },
    list_contacts: { state: 'generated' },
    import_contacts: { state: 'generated' },

    // ── The outgoing invoices ───────────────────────────────────────────────────────────────
    // The actions are the only path: finalize, delete the draft, mark paid and cancel.
    finalize_outgoing_invoice: { state: 'generated' },
    delete_outgoing_invoice_draft: { state: 'generated' },
    mark_outgoing_invoice_paid: { state: 'generated' },
    // `cancel_outgoing_invoice` books a Storno in the business's name, so the action carries
    // the APPROVAL flag itself (ADR 0008): the generated tool keeps the person's decision.
    cancel_outgoing_invoice: { state: 'generated' },

    // ── The invoice's project ───────────────────────────────────────────────────────────────
    // Setting and clearing are two actions, not one write with a switch.
    set_invoice_project: { state: 'generated' },
    clear_invoice_project: { state: 'generated' },

    // ── The recurring schedules ─────────────────────────────────────────────────────────────
    save_schedule: { state: 'generated' },
    create_recurring_invoice_draft: { state: 'generated' },
    // The schedules and the due ones are reports over the manifest — no tool does them.
    list_recurring_schedules: { state: 'generated' },
    list_due_recurring_invoices: { state: 'generated' },
    // The mail goes out in the business's name, so the action carries the APPROVAL flag: the
    // generated tool keeps the person's decision (ADR 0008) instead of running on its own.
    send_recurring_invoice_email: { state: 'generated' },

    // ── The zvE (the tax assessment) ────────────────────────────────────────────────────────
    // `elster_zve` only READS the recorded years — it never writes. So the three writes need
    // their own actions; the proposal reads a Paperless document and writes nothing.
    record_zve: { state: 'generated' },
    remove_zve: { state: 'generated' },
    suggest_zve: { state: 'generated' },

    // ── The import batches ──────────────────────────────────────────────────────────────────
    list_import_batches: { state: 'generated' },
    undo_import_batch: { state: 'generated' },

    // ── The backups ─────────────────────────────────────────────────────────────────────────
    list_backups: { state: 'generated' },
    create_backup: { state: 'generated' },
    // Person-only (c): a restore replaces the whole data directory with the content of an
    // archive — the person's books come back from a file.
    restore_backup: {
        state: 'exempt',
        reason: 'Person-only (c): it replaces the whole data directory with the content of an archive — the person’s books, invoices and ledger come back from a file.',
    },

    // ── The privacy acknowledgement ─────────────────────────────────────────────────────────
    // Person-only (b): it records that the PERSON read the tax administration's privacy notice —
    // a licence duty. An agent's acknowledgement is not the person's.
    acknowledge_privacy: {
        state: 'exempt',
        reason: 'Person-only (b): it records that the person read the privacy notice — a licence duty. An agent’s acknowledgement is not the person’s.',
    },

    // ── The assistant's approval requests ───────────────────────────────────────────────────
    // Person-only (a): it decides the assistant's own approval requests, so an agent could approve
    // the writes it queued itself.
    decide_approval_request: {
        state: 'exempt',
        reason: 'Person-only (a): it decides the assistant’s own approval requests — an agent could approve the writes it queued itself.',
    },

    // ── The setup of a new entity ───────────────────────────────────────────────────────────
    // Person-only (c): a new workspace with its accounts and sections — a new place where the
    // data goes.
    apply_entity_setup: {
        state: 'exempt',
        reason: 'Person-only (c): it writes a new entity with its accounts and its sections — a new workspace where the data goes.',
    },

    // ── The account connections ─────────────────────────────────────────────────────────────
    import_account_file: { state: 'generated' },
    import_bmf_rates: { state: 'generated' },

    // ── The user's own settings ─────────────────────────────────────────────────────────────
    // Person-only (a,c): the assistant switch and the agent choice (what the assistant may do),
    // and the backup folder and the backup recipient — the key every encrypted backup is sealed
    // to. The whole action is exempt; the harmless parts could become separate tools later.
    patch_user_settings: {
        state: 'exempt',
        reason: 'Person-only (a,c): the assistant switch and the agent choice, and the backup folder and the backup recipient — the key every encrypted backup is sealed to.',
    },

    // ── The credentials — secret by name ────────────────────────────────────────────────────
    connect_qonto: {
        state: 'exempt',
        reason: 'The input carries the Qonto secret key (`secretKey`) — a secret by name, so it must not travel through an agent.',
    },
    // The input carries the FinTS PIN (`pin`) — a secret by name — and the bank URL is the
    // remote endpoint the account's data comes from (person-only, c).
    connect_fints: {
        state: 'exempt',
        reason: 'The input carries the FinTS PIN (`pin`) — a secret by name, so it must not travel through an agent. Person-only (c) besides: it sets the FinTS server URL — the remote endpoint the account’s data is fetched from.',
    },

    // ── The findings, the reviews and the reminders ─────────────────────────────────────────
    // Marking a finding as checked: the action recomputes the finding first and stores the
    // fingerprint of the one that was on screen.
    mark_hint_done: { state: 'generated' },
    // Confirming a booking's category: the action refuses a booking that was rebooked by hand.
    confirm_classification: { state: 'generated' },
    resolve_refund: { state: 'generated' },
    unassign_project: { state: 'generated' },
    draft_reminder: { state: 'generated' },
    // The action calls the same markiereMahnungVersandt as the CLI.
    mark_reminder_sent: { state: 'generated' },
    // Splitting a booking: the action has the `despiteFiling` switch and the decidedBy marker.
    save_split: { state: 'generated' },
    unassign_split: { state: 'generated' },
    assign_project: { state: 'generated' },

    // ── The ERiC runtime and the submitter ──────────────────────────────────────────────────
    // Person-only (c): the folder the ERiC runtime is loaded from — which code and which
    // plugins handle the submission.
    save_eric_home: {
        state: 'exempt',
        reason: 'Person-only (c): it sets the folder the ERiC runtime is loaded from — which code and which plugins handle the submission.',
    },
    // Person-only (c): the path of the ELSTER certificate — the key pair the return is signed
    // with.
    save_keystore_path: {
        state: 'exempt',
        reason: 'Person-only (c): it sets the path of the ELSTER certificate — the key pair the return is signed with.',
    },
    save_elster_submitter: { state: 'generated' },

    // ── The support prompt ──────────────────────────────────────────────────────────────────
    claim_support_prompt: { state: 'generated' },

    // ── The invoice mail history ────────────────────────────────────────────────────────────
    record_invoice_mail_attempt: { state: 'generated' },
    record_invoice_sent: { state: 'generated' },

    // ── The reads: the reports (ADR 0006 step 2b) ──────────────────────────────────────────
    // A read is not a write: it changes nothing, so it is not a command — no id, no journal
    // row, no serialization. It is exposed like any other catalog action; the difference is the
    // `readOnlyHint: true` its generated tool carries, which keeps the command layer, the write
    // guard and the approval router out of its way.
    //
    // The private income-tax estimate has no tool of its own — the server could not compute it
    // before, because the estimate needs the entity's ESt config.
    est_report: { state: 'generated' },
    // The VAT return of a period: the server had no tool for it either. Its siblings (the EÜR,
    // the USt-Jahreserklärung, the GewSt, the Feststellung) already have one.
    ustva_report: { state: 'generated' },
    // The EÜR, the USt-Jahreserklärung, the GewSt and the Feststellung.
    euer_report: { state: 'generated' },
    uste_report: { state: 'generated' },
    gewst_report: { state: 'generated' },
    feststellung_report: { state: 'generated' },
    // The final accounts of a business that is being wound up have no tool of their own.
    aufgabebilanz_report: { state: 'generated' },

    // ── The ELSTER group (step 2c, PR 6) ────────────────────────────────────────────────────
    // The reads the CLI offered as leaf commands and the two decisions the old one tool kept in
    // its branches. Each one calls the same core function the CLI calls.
    explain_figure: { state: 'generated' },
    calculate_available_funds: { state: 'generated' },
    list_findings: { state: 'generated' },
    list_bookings_to_review: { state: 'generated' },
    list_refunds: { state: 'generated' },
    list_splits: { state: 'generated' },
    show_project_result: { state: 'generated' },
    list_recurring_costs: { state: 'generated' },
    read_master_data: { state: 'generated' },
    compute_cross_checks: { state: 'generated' },
    read_decision_log: { state: 'generated' },
    read_period_status: { state: 'generated' },
    // Linking a refund CHANGES the EÜR and the VAT figures.
    link_refund: { state: 'generated' },
    // Rejecting a candidate: the candidate is refused, the refund stays open.
    reject_refund_candidate: { state: 'generated' },
    // The owner's decision on one recurring-cost series.
    decide_recurring_cost: { state: 'generated' },

    // ── The reads beside the reports (ADR 0006 step 2d, slice 2) ───────────────────────────
    // The CLI offered these as leaf commands and the server had no tool for them. Each one is a
    // READ: it calls the same core function the CLI calls and answers with the data.

    // The assistant's approval queue.
    list_approval_requests: { state: 'generated' },
    get_approval_request: { state: 'generated' },

    // The command journal — the writes that ran, with their input and their outcome.
    list_command_journal: { state: 'generated' },
    get_command_journal_entry: { state: 'generated' },

    // The projects, their rules and their assignment.
    list_projects: { state: 'generated' },
    get_project: { state: 'generated' },
    list_project_rules: { state: 'generated' },

    // The time tracking.
    list_time_entries: { state: 'generated' },
    time_report: { state: 'generated' },
    current_time_tracking: { state: 'generated' },

    // The ledger and the configuration.
    ledger_status: { state: 'generated' },
    show_config: { state: 'generated' },
    validate_config: { state: 'generated' },

    // The API probe.
    check_apis: { state: 'generated' },

    // The revenue listing and the tax account.
    build_revenue_listing: { state: 'generated' },
    get_tax_account_report: { state: 'generated' },

    // The financing calculations.
    compute_financing_need: { state: 'generated' },
    compute_household_budget: { state: 'generated' },
    compute_financing_scenarios: { state: 'generated' },
    compute_financing_documents: { state: 'generated' },

    // The exports — the CAMT file and the Qonto XLS.
    camt_export_summary: { state: 'generated' },
    camt_export_list: { state: 'generated' },
    camt_export_search: { state: 'generated' },
    qonto_export_summary: { state: 'generated' },
    qonto_export_list: { state: 'generated' },
    qonto_export_search: { state: 'generated' },

    // The mailbox setup of the Belege-Eingang. The answer never carries the password.
    show_mail_config: { state: 'generated' },

    // The Paperless lookups. The mail accounts are stripped of their password before the answer
    // leaves — the secret rule for reads.
    list_paperless_correspondents: { state: 'generated' },
    get_paperless_correspondent: { state: 'generated' },
    list_paperless_custom_fields: { state: 'generated' },
    get_paperless_custom_field: { state: 'generated' },
    get_paperless_document_type: { state: 'generated' },
    get_paperless_tag: { state: 'generated' },
    list_paperless_mail_accounts: { state: 'generated' },
    get_paperless_mail_account: { state: 'generated' },
    list_paperless_mail_rules: { state: 'generated' },
    get_paperless_mail_rule: { state: 'generated' },
    list_paperless_processed_mail: { state: 'generated' },
    get_paperless_processed_mail_item: { state: 'generated' },
    get_paperless_document_assignment: { state: 'generated' },

    // The Qonto lookups.
    get_qonto_organisation: { state: 'generated' },
    list_qonto_bank_accounts: { state: 'generated' },
    get_qonto_bank_account: { state: 'generated' },
    list_qonto_clients: { state: 'generated' },
    list_qonto_invoices: { state: 'generated' },
    list_qonto_statements: { state: 'generated' },
    get_qonto_statement: { state: 'generated' },

    // The ELSTER XML builds — the very strings the CLI's `generate-xml` writes to a file.
    generate_ustva_xml: { state: 'generated' },
    generate_euer_xml: { state: 'generated' },
    generate_uste_xml: { state: 'generated' },
    generate_gewst_xml: { state: 'generated' },
    generate_feststellung_xml: { state: 'generated' },
    generate_est_xml: { state: 'generated' },

    // The ERiC checks — a LOCAL library, no network, no PIN.
    validate_ustva_eric: { state: 'generated' },
    validate_euer_eric: { state: 'generated' },
    validate_uste_eric: { state: 'generated' },
    validate_gewst_eric: { state: 'generated' },
    validate_feststellung_eric: { state: 'generated' },
    validate_est_eric: { state: 'generated' },

    // ── The write: Paperless' trash ─────────────────────────────────────────────────────────
    // A SOFT delete: the document leaves the lists but stays restorable for Paperless' retention
    // window. The CLI's `paperless trash` calls the same `paperlessTrashDocument`.
    trash_paperless_document: { state: 'generated' },

    // ── The parity gaps, slice 3 ───────────────────────────────────────────────────────────
    // The ledger: `ledger init` and `ledger import` call the same `ledgerInit` and
    // `ledgerImportFromStore`. The import overwrites the ledger's rows, so it refuses without
    // `force` — the flag is part of the action, not a separate gate.
    ledger_init: { state: 'generated' },
    ledger_import: { state: 'generated' },

    // The demo seed writes into the DEMO directory — never into the person's own store. The CLI's
    // `demo seed` calls the same `seedDemo`.
    seed_demo: { state: 'generated' },

    // Person-only (c): the migration moves the scattered config files into ONE manifest and
    // writes a backup of them — it changes WHERE the configuration lives. Where the person's
    // books live is the person's call.
    config_migrate: {
        state: 'exempt',
        reason: 'Person-only (c): it changes where the configuration lives — the scattered files become one manifest — and writes a backup of them.',
    },

    // The private ESt intake: the household timeline and the childcare costs of a child. The
    // CLI's `elster est intake-haushalt` / `intake-kinderbetreuung` call the same core functions.
    est_intake_haushalt: { state: 'generated' },
    est_intake_kinderbetreuung: { state: 'generated' },

    // The bookkeeping decision for one transaction, WITH its decision log. The CLI's
    // `elster reclassify` does both in one go and shows the log, so this action is the one the
    // parity row points at.
    record_classification_decision_with_log: { state: 'generated' },

    // The filing: the readiness plan, the Prüfblatt and the annexes of the Aufgabebilanz. The
    // CLI's `elster wizard`, `elster est pruefblatt` and `elster aufgabebilanz export` call the
    // same core functions.
    tax_return_plan: { state: 'generated' },
    est_pruefblatt: { state: 'generated' },
    aufgabebilanz_export: { state: 'generated' },

    // The projects: the suggestion which project a recurring invoice belongs to. The CLI's
    // `projects suggest` calls the same `suggestProjects`.
    suggest_projects: { state: 'generated' },

    // The financing: three pure calculations. The CLI's `finanzierung darlehen` / `mix` /
    // `tragbar` call the same kernel.
    financing_loan_plan: { state: 'generated' },
    financing_mix: { state: 'generated' },
    financing_max_loan: { state: 'generated' },

    // The reconciliation against the local store, in bulk. The CLI's `reconcile store` calls the
    // same `reconcileStoreBatch`.
    reconcile_store_batch: { state: 'generated' },

    // The time import from the old tracker's CSV. The CLI's `time import` calls the same
    // `parseLegacyTimeCsv` and `importTimeRows`.
    import_time_csv: { state: 'generated' },

    // The exports of an own invoice: the PDF and the XRechnung XML. The CLI's `invoices self pdf`
    // / `invoices self xml` call the same core functions.
    outgoing_invoice_pdf: { state: 'generated' },
    outgoing_invoice_xml: { state: 'generated' },

    // The deadline reminder. It raises a DESKTOP NOTIFICATION on the person's screen — it reaches
    // out of the app, so it asks for the person's approval.
    notify_deadlines: { state: 'generated' },

    // ── The parity gaps, slice 3b ─────────────────────────────────────────────────────────
    // The gaps that reach OUT: the mailbox, the Paperless resources, the INWX invoices, the Qonto
    // invoice mail, the transaction sync, the filing protocol import and the Qonto⇄Paperless match.

    // The mailbox setup: the server, the folder and the filters. The CLI's
    // `belege mail-konfig setzen` calls the same `saveMailEingang`. The password is NEVER an
    // input — it lives in the OS keyring.
    setup_mailbox: { state: 'generated' },
    // The CLI's `belege mail-konfig entfernen` calls the same `saveMailEingang`.
    remove_mailbox: { state: 'generated' },
    // The stored mailbox password lives in the OS keyring — it is the person's own credential, so
    // only they may delete it. The action is flagged person-only.
    delete_mailbox_password: {
        state: 'exempt',
        reason: "Person-only: the keyring entry is the person's own credential.",
    },

    // The Paperless resources. The CLI's `paperless document-types` / `correspondents` / `tags` /
    // `custom-fields` call the same read functions. The correspondents and the custom fields were
    // already catalog actions and are listed above with the other Paperless lookups — here only
    // the two that were missing.
    list_paperless_document_types: { state: 'generated' },
    list_paperless_tags: { state: 'generated' },
    // The CLI's `paperless setup-fields` calls the same `setupPaperlessFields`.
    setup_paperless_fields: { state: 'generated' },
    // The CLI's `paperless extract-invoice-fields-incoming` / `-outgoing` call the same
    // `extractInvoiceFields`.
    extract_incoming_invoice_fields: { state: 'generated' },
    extract_outgoing_invoice_fields: { state: 'generated' },
    // The CLI's `paperless duplicates` calls the same `findAndMergeDuplicates`. Merging moves
    // documents to the trash, so the action asks for the person's approval.
    merge_duplicate_invoices: { state: 'generated' },
    // The CLI's `paperless import-amazon` calls the same `importAmazonReceipts`.
    import_amazon_receipts: { state: 'generated' },

    // The INWX invoices. The CLI's `invoices list` / `download` / `import` / `update` call the same
    // provider functions. The INWX credentials come from the environment, never from the input.
    list_inwx_invoices: { state: 'generated' },
    download_inwx_invoices: { state: 'generated' },
    import_inwx_invoices: { state: 'generated' },
    update_inwx_invoices: { state: 'generated' },

    // The invoice mail to the customer. The CLI's `qonto invoice send` calls the same
    // `qontoSendInvoice`. The mail reaches somebody who did not give the order, so the action
    // asks for the person's approval.
    update_qonto_invoice: { state: 'generated' },
    send_qonto_invoice: { state: 'generated' },

    // The transaction sync. The CLI's `transactions sync` calls the same `syncTransactions`. A
    // FinTS account that would need a TAN is reported as `needsPerson`, never waited for.
    sync_transactions: { state: 'generated' },

    // The filing protocols. The CLI's `elster import-protokolle` calls the same `importProtokolle`.
    import_filing_protocols: { state: 'generated' },

    // The Qonto⇄Paperless match. The CLI's `sync match-qonto-paperless --auto` calls the same
    // `matchQontoPaperless` and `runAutoMatch`.
    match_qonto_paperless: { state: 'generated' },

    // ── The parity gaps, slice 3c: the FinTS calls ────────────────────────────────────────
    // The CLI's `fints accounts` / `tan-methods` read the same persisted banking data; the actions
    // answer "sync first" when there is none. The bank is not contacted.
    list_fints_accounts: { state: 'generated' },
    list_fints_tan_methods: { state: 'generated' },
    // The CLI's `fints balance` / `transactions` / `sync` make the call in the terminal. The agent
    // cannot answer the bank's TAN, so the action QUEUES a `bank` request the desktop app runs.
    request_bank_fetch: { state: 'generated' },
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

/**
 * The actions whose hand-written tool does the SAME write only in part, or that the coverage table
 * does not name because the action is `generated` (or exempt) and the tool still exists — action →
 * the hand-written tool it stands in for.
 *
 * Together with the `covered` entries these are the PAIRS the guard tests compare: whatever a
 * hand-written tool guards (tax capability, row hash, approval, effects, group), its counterpart
 * action must guard the same, so deleting the tool loses nothing. An entry leaves this table with
 * the tool it names (issue #304, step 2c).
 */
export const PARTIAL_COUNTERPARTS: Readonly<Record<string, string>> = {
    // The tool's readiness adds the snapshot.
    tax_return_plan: 'elster_submit_readiness',
    // `elster_zve` is the READ of the recorded years; its three writes are catalog actions.
    record_zve: 'elster_zve',
    remove_zve: 'elster_zve',
    suggest_zve: 'elster_zve',
    // The twins of the withheld tools (exempt: the tool is the only door).
    sign_off_filing: 'sign_off_filing',
    submit_filing: 'submit_filing',
};

/**
 * The hand-written tool that stands for this catalog action — a `covered` tool or a
 * {@link PARTIAL_COUNTERPARTS} entry — or `null` when no hand-written tool does.
 */
export function handCounterpartOf(actionName: string): string | null {
    const coverage = CATALOG_COVERAGE[actionName];
    if (coverage?.state === 'covered') return coverage.tool;
    return PARTIAL_COUNTERPARTS[actionName] ?? null;
}

/** The catalog actions that are deliberately not exposed, by name. */
export function exemptActions(): string[] {
    return Object.entries(CATALOG_COVERAGE)
        .filter(([, coverage]) => coverage.state === 'exempt')
        .map(([name]) => name)
        .sort();
}

/**
 * The catalog actions only the PERSON may run — with the reason the catalog wrote down.
 *
 * The list is DERIVED from the actions' own `personOnly` flag, not written by hand: an action
 * that is flagged person-only is exempt whatever the coverage table says, and one that is not
 * flagged is never exempt for that reason.
 */
export function personOnlyExemptions(): { name: string; reason: string }[] {
    return listCatalogActions()
        .map((action) => action.name)
        .filter((name) => isPersonOnly(name))
        .map((name) => ({ name, reason: personOnlyReasonOf(name) ?? '' }))
        .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The approval-gated and withheld tools a catalog action is a TWIN of — a second door to the
 * same write, which would let an agent decide alone what ADR 0008 reserves for the person.
 *
 * A twin says the same thing as the gated tool, in the naming style of its own list: the catalog
 * names a write after the VERB (`cancel_outgoing_invoice`), the MCP tools after the OBJECT
 * (`remove_filing`). So a twin is an action whose name is the tool's name, or whose verb is the
 * tool's verb: `submit_filing` is a twin of `submit_filing`.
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
 * Three things forbid it, and all three are DERIVED, so a new catalog action cannot slip past
 * them:
 *
 *   - a **secret** in the input (the field names the core's redaction rule names);
 *   - a **twin** of an approval-gated or withheld tool — a second, ungated door to a write ADR
 *     0008 reserves for the person;
 *   - the action being **person-only** — it changes what the assistant may do, records the
 *     person's own consent, changes where the data or the backups go, or signs and submits.
 */
export function mayBeGenerated(actionName: string): boolean {
    const coverage = CATALOG_COVERAGE[actionName];
    if (!coverage || coverage.state !== 'generated') return false;
    if (secretFieldsOf(actionName).length > 0) return false;
    if (isPersonOnly(actionName)) return false;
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
