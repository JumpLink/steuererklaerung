/**
 * The CLI↔MCP parity table (ADR 0006 step 2b): every CLI leaf command and what the MCP server
 * offers for it.
 *
 * ## Why a table and not a test
 *
 * The point of the table is that a person can READ the parity: which CLI commands the agent can
 * do, which it cannot, and why. A test that only asserts "every leaf has a target" cannot show
 * that; it can only fail. So the mapping lives here as DATA — one row per CLI leaf command, keyed
 * by the path the user types (`elster est report`) — and the test checks the table against reality
 * (see `app/tests/unit/frontends/cli-parity.test.ts`).
 *
 * ## The three kinds of row
 *
 * - `catalog: '<action>'` — the command is covered by a catalog action. The generated
 *   `steuer <action>` command ALWAYS runs it, on the terminal of the person. The MCP server
 *   exposes it as a GENERATED tool only when the action may be generated at all: an action that
 *   is person-only or whose input carries a secret is withheld from the agent, and the row then
 *   says "the CLI runs it", not "the agent may call it".
 * - `exempt: '<category>: <reason>'` — the command is deliberately not exposed to an agent. The
 *   category is one of `person-only` or `local-file`.
 * - `gap: '<one line>'` — the command has no agent-facing counterpart yet. Every gap is a
 *   to-do, and the count is the RATCHET: `MAX_PARITY_GAPS` below.
 *
 * ## `writes: true` — the row says what the CLI command does
 *
 * A row that names a target also says whether the CLI command WRITES: `writes: true` on a
 * `catalog` or `tool` row means "the person types this and something changes". A row without the
 * flag is a command that only reads.
 *
 * The flag is what keeps the table honest about the one mistake that matters: a command that
 * writes must not be pointed at a READ-only tool. `zve record` once pointed at the zvE read, a
 * tool that only reads the zvE — so the agent could "record" a value and nothing happened. The
 * test compares every row's flag with the target's OWN annotation (a catalog action's `effects`,
 * a tool's `readOnlyHint`), so that mistake fails the build instead of shipping.
 *
 * ## Why the exemptions are categories and not free text
 *
 * A free-text exemption is a loophole: the next command can claim "it is special". A fixed
 * category set makes the exemptions countable and reviewable — a person can ask "how many commands
 * does the agent not get, and why?" and get an answer per category. The two categories that no row
 * uses any more are GONE from the set (`secret` and `interactive`): a command that carries a
 * credential or needs a human in the loop now has a catalog action whose own facts withhold it
 * from the agent, so the row names that action instead of claiming a category. The two that are
 * left:
 *
 * - `person-only` — the command acts on the person themselves: their settings, their consent,
 *   their approval. The catalog action carries `personOnly: true`, and the test checks that.
 * - `local-file` — the command is bound to a file ON THE PERSON'S DISK in a way no agent can
 *   substitute: the person picks the file by hand and no MCP counterpart could carry the content.
 *
 * ## The rule behind the exemptions
 *
 * An exemption is a CLAIM that an agent cannot meaningfully do the command. So the claim has to
 * survive one question: *could an agent do this, somehow, with the tools the MCP server offers?*
 *
 * - If the DATA or the EFFECT would be useful to an agent, it is a **gap**, not an exemption.
 *   A gap is a to-do; an exemption is a decision. Deciding "nobody may do this" to make the
 *   ratchet look good is exactly the failure this table exists to prevent.
 * - If a file is the obstacle, the obstacle is usually the PATH, not the content: the MCP server
 *   runs on the person's machine, so an agent can hand over the file's CONTENT (base64, like
 *   `import_account_file` does) and the import runs. The CLI's path argument is a CLI-shaped
 *   detail, not a reason to hide the capability.
 * - If the CLI prompts, the underlying capability may still be reachable non-interactively
 *   (`--auto`, `--dry-run`). Where it is, the row names the tool that does it. Where it is not, the
 *   row is a gap.
 * - A credential or a human in the loop is NOT a category any more: the action that carries the
 *   secret, or the one that is person-only, is withheld from the agent by the catalog's own rules
 *   — so the row names the action and the withholding follows from the action, not from a
 *   sentence in this table.
 * - `local-file` is therefore the NARROWEST of the categories: it covers the commands whose
 *   whole point is a file the person handles by hand (a calendar export written into their
 *   calendar app, a backup archive in their own data dir).
 *
 * The reasons are written in English: the code is English, and a reason is read by whoever
 * maintains the table next.
 *
 * ## The ratchet
 *
 * `MAX_PARITY_GAPS` is the number of gaps at the end of this slice. Later slices LOWER it. It is
 * not raised for a new CLI command: a command that lands without a row here fails the test, and
 * raising the constant to make the test pass would turn the ratchet off. The one case that moves
 * it is a gap that was HIDDEN behind a wrong row — the write check below finds those.
 *
 * ## Where the keys come from
 *
 * The keys are NOT typed by hand — they are the leaf commands of the real CLI tree, enumerated by
 * `leaf-commands.ts` from the same `CommandModule` objects `main.ts` registers. A test compares
 * the two, so a command added to the CLI without a row here fails the build.
 */

import { listCliLeafCommands, type CliCommandTree } from './leaf-commands.ts';
import { CLI_COMMAND_MODULES } from './main.ts';

/**
 * The categories a command can be exempt under.
 *
 * The set is closed: an exemption with another category is a typo, and the test rejects it.
 *
 * A category that no row uses any more is removed from the set — an exemption category nobody
 * exempts under is a claim about the world that nothing backs.
 */
export const PARITY_EXEMPT_CATEGORIES = ['person-only', 'local-file'] as const;

/** One exemption category. */
export type ParityExemptCategory = (typeof PARITY_EXEMPT_CATEGORIES)[number];

/** What the MCP server offers for one CLI leaf command. */
export type ParityEntry =
    /**
     * Covered by a catalog action.
     *
     * The action is what the CLI runs — the generated `steuer <action>` command always runs it, on
     * the terminal of the person, whether the action is person-only or carries a secret.
     *
     * Whether the MCP server exposes it as a GENERATED tool is a second question, and the action
     * itself answers it: an action that is **person-only** or whose input carries a **secret** is
     * withheld from the agent (see `mayBeGenerated`), so the row says "the capability exists and
     * the CLI runs it", not "the agent may call it". The test below checks both halves.
     */
    | { readonly catalog: string; readonly writes?: boolean }
    /** Deliberately not exposed to an agent, with a category and a reason. */
    | { readonly exempt: string }
    /** No agent-facing counterpart yet. */
    | { readonly gap: string };

/**
 * The parity table: the CLI leaf command path → what the MCP server offers for it.
 *
 * The keys are the paths the user types. The values are one of the four kinds of `ParityEntry`.
 */
export const CLI_PARITY: Readonly<Record<string, ParityEntry>> = {
    'approvals approve': { catalog: 'decide_approval_request', writes: true },
    'approvals list': { catalog: 'list_approval_requests' },
    'approvals reject': { catalog: 'decide_approval_request', writes: true },
    'approvals show': { catalog: 'get_approval_request' },
    'backup create': { catalog: 'create_backup', writes: true },
    'backup key init': { catalog: 'init_archive_key', writes: true },
    'backup key rotate': { catalog: 'rotate_archive_key', writes: true },
    'backup list': { catalog: 'list_backups' },
    'backup restore': { catalog: 'restore_backup', writes: true },
    'belege herkunft': { catalog: 'get_document_origin' },
    'belege hinzufuegen': { catalog: 'upload_paperless_document', writes: true },
    'belege mail-abruf': { catalog: 'mail_fetch', writes: true },
    'belege mail-konfig anzeigen': { catalog: 'show_mail_config' },
    'belege mail-konfig entfernen': { catalog: 'remove_mailbox', writes: true },
    'belege mail-konfig setzen': { catalog: 'setup_mailbox', writes: true },
    'belege mail-passwort loeschen': { catalog: 'delete_mailbox_password', writes: true },
    'belege mail-passwort speichern': { catalog: 'save_mailbox_password', writes: true },
    'belege regel-entfernen': { catalog: 'remove_document_rule', writes: true },
    'belege regel-merken': { catalog: 'add_document_rule', writes: true },
    'belege regeln': { catalog: 'list_document_rules' },
    'belege zuruecknehmen': { catalog: 'undo_document_rule', writes: true },
    'bmf-kurse import': { catalog: 'import_bmf_rates', writes: true },
    'buchungen aufteilen': { catalog: 'save_split', writes: true },
    'buchungen aufteilungen': { catalog: 'list_splits' },
    'buchungen bestaetigen': { catalog: 'confirm_classification', writes: true },
    'buchungen erstattung': { catalog: 'link_refund', writes: true },
    'buchungen erstattungen': { catalog: 'list_refunds' },
    'buchungen zu-pruefen': { catalog: 'list_bookings_to_review' },
    'camt-export list': { catalog: 'camt_export_list' },
    'camt-export search': { catalog: 'camt_export_search' },
    'camt-export summary': { catalog: 'camt_export_summary' },
    'check-apis': { catalog: 'check_apis' },
    'commands list': { catalog: 'list_command_journal' },
    'config add-entity': { catalog: 'update_entity', writes: true },
    'config init': { catalog: 'update_entity', writes: true },
    'config migrate': { catalog: 'config_migrate', writes: true },
    'config remove-entity': { catalog: 'remove_entity', writes: true },
    'config rename-entity': { catalog: 'update_entity', writes: true },
    'config show': { catalog: 'show_config' },
    'config validate': { catalog: 'validate_config' },
    'contacts add': { catalog: 'save_contact', writes: true },
    'contacts list': { catalog: 'list_contacts' },
    'contacts remove': { catalog: 'remove_contact', writes: true },
    'contracts abgleich': { catalog: 'match_contract' },
    'contracts archivieren': { catalog: 'archive_contract', writes: true },
    'contracts buchung': { catalog: 'decide_contract_transaction', writes: true },
    'contracts dokument': { catalog: 'link_contract_document', writes: true },
    'contracts fristen': { catalog: 'list_contract_deadlines' },
    'contracts liste': { catalog: 'list_contracts' },
    'contracts speichern': { catalog: 'save_contract', writes: true },
    'contracts vorschlag': { catalog: 'suggest_contract_from_document' },
    'contracts zeigen': { catalog: 'get_contract' },
    'demo seed': { catalog: 'seed_demo', writes: true },
    'elster aufgabebilanz export': { catalog: 'aufgabebilanz_export', writes: true },
    'elster aufgabebilanz report': { catalog: 'aufgabebilanz_report' },
    'elster crosscheck': { catalog: 'compute_cross_checks' },
    'elster datenschutz': { catalog: 'acknowledge_privacy', writes: true },
    'elster eric': { catalog: 'save_eric_home', writes: true },
    'elster est generate-xml': { catalog: 'generate_est_xml' },
    'elster est intake-entlastung': { catalog: 'save_est_jahr', writes: true },
    'elster est intake-haushalt': { catalog: 'est_intake_haushalt', writes: true },
    'elster est intake-kinderbetreuung': { catalog: 'est_intake_kinderbetreuung', writes: true },
    'elster est intake-lohnersatz': { catalog: 'save_est_jahr', writes: true },
    'elster est pruefblatt': { catalog: 'est_pruefblatt', writes: true },
    'elster est report': { catalog: 'est_report' },
    'elster est validate-eric': { catalog: 'validate_est_eric' },
    'elster euer generate-xml': { catalog: 'generate_euer_xml' },
    'elster euer report': { catalog: 'euer_report' },
    'elster euer validate-eric': { catalog: 'validate_euer_eric' },
    'elster explain': { catalog: 'explain_figure' },
    'elster feststellung generate-xml': { catalog: 'generate_feststellung_xml' },
    'elster feststellung report': { catalog: 'feststellung_report' },
    'elster feststellung validate-eric': { catalog: 'validate_feststellung_eric' },
    'elster filing record-web': { catalog: 'record_web_filing', writes: true },
    'elster gewst generate-xml': { catalog: 'generate_gewst_xml' },
    'elster gewst report': { catalog: 'gewst_report' },
    'elster gewst validate-eric': { catalog: 'validate_gewst_eric' },
    'elster kontoabfrage': { catalog: 'query_tax_account', writes: true },
    'elster lock': { catalog: 'lock_period', writes: true },
    'elster pin': { catalog: 'manage_elster_pin', writes: true },
    'elster reclassify': { catalog: 'record_classification_decision_with_log', writes: true },
    'elster setup': { catalog: 'setup_eric', writes: true },
    'elster signoff revoke': { catalog: 'revoke_signoff', writes: true },
    'elster signoff sign': { catalog: 'sign_off_filing', writes: true },
    'elster signoff status': { catalog: 'read_signoff_status' },
    'elster snapshot': { catalog: 'create_filing_snapshot', writes: true },
    'elster stammdaten': { catalog: 'read_master_data' },
    'elster steuerkonto': { catalog: 'get_tax_account_report' },
    'elster submit': { catalog: 'submit_filing', writes: true },
    'elster uste generate-xml': { catalog: 'generate_uste_xml' },
    'elster uste report': { catalog: 'uste_report' },
    'elster uste validate-eric': { catalog: 'validate_uste_eric' },
    'elster ustva generate-xml': { catalog: 'generate_ustva_xml' },
    'elster ustva report': { catalog: 'ustva_report' },
    'elster ustva validate-eric': { catalog: 'validate_ustva_eric' },
    'elster wizard': { catalog: 'tax_return_plan' },
    'filing attach-doc': { catalog: 'attach_filing_document', writes: true },
    'filing detach-doc': { catalog: 'detach_filing_document', writes: true },
    'filing docs': { catalog: 'list_filing_documents' },
    'filing import-protokoll': { catalog: 'import_filing_protocols', writes: true },
    'filing list': { catalog: 'list_filings' },
    'filing record': { catalog: 'record_filing', writes: true },
    'filing remove': { catalog: 'remove_filing', writes: true },
    'finanzierung bedarf': { catalog: 'compute_financing_need' },
    'finanzierung darlehen': { catalog: 'financing_loan_plan' },
    'finanzierung haushalt': { catalog: 'compute_household_budget' },
    'finanzierung mix': { catalog: 'financing_mix' },
    'finanzierung szenario': { catalog: 'compute_financing_scenarios' },
    'finanzierung tragbar': { catalog: 'financing_max_loan' },
    'finanzierung unterlagen': { catalog: 'compute_financing_documents' },
    'fints accounts': { catalog: 'list_fints_accounts' },
    'fints balance': { catalog: 'request_bank_fetch', writes: true },
    'fints statements': { catalog: 'apply_fints_statements', writes: true },
    'fints sync': { catalog: 'request_bank_fetch', writes: true },
    'fints tan-methods': { catalog: 'list_fints_tan_methods' },
    'fints transactions': { catalog: 'request_bank_fetch', writes: true },
    'frei-verfuegbar': { catalog: 'calculate_available_funds' },
    'fristen ics': { catalog: 'write_deadlines_ics', writes: true },
    'fristen notify': { catalog: 'notify_deadlines', writes: true },
    'hinweise liste': { catalog: 'list_hints' },
    'hinweise ok': { catalog: 'mark_hint_done', writes: true },
    'invoices e-rechnung lesen': { catalog: 'read_e_invoice' },
    'invoices inwx download': { catalog: 'download_inwx_invoices', writes: true },
    'invoices inwx import': { catalog: 'import_inwx_invoices', writes: true },
    'invoices inwx list': { catalog: 'list_inwx_invoices' },
    'invoices inwx update': { catalog: 'update_inwx_invoices', writes: true },
    'invoices recurring create': { catalog: 'create_recurring_invoice_draft', writes: true },
    'invoices recurring due': { catalog: 'list_due_recurring_invoices' },
    // The CLI prints the draft; the agent tool really sends it - and asks for approval first.
    'invoices recurring email': { catalog: 'send_recurring_invoice_email' },
    'invoices recurring ics': { catalog: 'write_recurring_invoices_ics', writes: true },
    'invoices recurring list': { catalog: 'list_recurring_schedules' },
    'invoices recurring notify': { catalog: 'notify_recurring_invoices', writes: true },
    'invoices recurring reconcile': { catalog: 'reconcile_recurring_invoices', writes: true },
    'invoices recurring set-project': { catalog: 'save_schedule', writes: true },
    'invoices self cancel': { catalog: 'cancel_outgoing_invoice', writes: true },
    'invoices self caps': { catalog: 'get_invoice_capabilities' },
    'invoices self create': { catalog: 'save_outgoing_invoice_draft', writes: true },
    'invoices self delete': { catalog: 'delete_outgoing_invoice_draft', writes: true },
    'invoices self doppelzahlung': { catalog: 'list_duplicate_payments' },
    'invoices self doppelzahlung-entscheiden': { catalog: 'decide_duplicate_payment', writes: true },
    'invoices self finalize': { catalog: 'finalize_outgoing_invoice', writes: true },
    'invoices self forderungen': { catalog: 'list_receivables' },
    'invoices self list': { catalog: 'list_outgoing_invoices' },
    'invoices self mahnung': { catalog: 'mark_reminder_sent', writes: true },
    'invoices self mark-paid': { catalog: 'mark_outgoing_invoice_paid', writes: true },
    'invoices self pdf': { catalog: 'outgoing_invoice_pdf', writes: true },
    'invoices self projekt': { catalog: 'set_invoice_project', writes: true },
    'invoices self show': { catalog: 'get_outgoing_invoice' },
    'invoices self suggest-paid': { catalog: 'suggest_paid_invoices' },
    'invoices self xml': { catalog: 'outgoing_invoice_xml', writes: true },
    'laufende-kosten entscheiden': { catalog: 'decide_recurring_cost', writes: true },
    'laufende-kosten liste': { catalog: 'list_recurring_costs' },
    'ledger import': { catalog: 'ledger_import', writes: true },
    'ledger init': { catalog: 'ledger_init', writes: true },
    'ledger status': { catalog: 'ledger_status' },
    mcp: { exempt: 'local-file: starts the very MCP server the agent is talking to' },
    'paperless classify-documents': { catalog: 'classify_documents', writes: true },
    'paperless correspondent': { catalog: 'get_paperless_correspondent' },
    'paperless correspondents': { catalog: 'list_paperless_correspondents' },
    'paperless custom-field': { catalog: 'get_paperless_custom_field' },
    'paperless custom-fields': { catalog: 'list_paperless_custom_fields' },
    'paperless document': { catalog: 'get_paperless_document' },
    'paperless documents': { catalog: 'search_paperless_documents' },
    'paperless document-type': { catalog: 'get_paperless_document_type' },
    'paperless document-types': { catalog: 'list_paperless_document_types' },
    'paperless extract-invoice-fields-incoming': {
        catalog: 'extract_incoming_invoice_fields',
        writes: true,
    },
    'paperless extract-invoice-fields-outgoing': {
        catalog: 'extract_outgoing_invoice_fields',
        writes: true,
    },
    'paperless find-duplicates-incoming': { catalog: 'merge_duplicate_invoices', writes: true },
    'paperless find-duplicates-outgoing': { catalog: 'merge_duplicate_invoices', writes: true },
    'paperless import-amazon': { catalog: 'import_amazon_receipts', writes: true },
    'paperless mail-account': { catalog: 'get_paperless_mail_account' },
    'paperless mail-accounts': { catalog: 'list_paperless_mail_accounts' },
    'paperless mail-rule': { catalog: 'get_paperless_mail_rule' },
    'paperless mail-rules': { catalog: 'list_paperless_mail_rules' },
    'paperless processed-mail': { catalog: 'list_paperless_processed_mail' },
    'paperless processed-mail-item': { catalog: 'get_paperless_processed_mail_item' },
    'paperless review-metadata': { catalog: 'review_document_metadata', writes: true },
    'paperless setup-fields': { catalog: 'setup_paperless_fields', writes: true },
    'paperless tag': { catalog: 'get_paperless_tag' },
    'paperless tags': { catalog: 'list_paperless_tags' },
    'paperless task': { catalog: 'get_paperless_processing_status' },
    'paperless trash': { catalog: 'trash_paperless_document', writes: true },
    'paperless update': { catalog: 'update_paperless_document', writes: true },
    'paperless upload': { catalog: 'upload_paperless_document', writes: true },
    'paperless zuordnung': { catalog: 'get_paperless_document_assignment' },
    'projects add': { catalog: 'add_project', writes: true },
    'projects assign': { catalog: 'assign_project', writes: true },
    'projects edit': { catalog: 'update_project', writes: true },
    'projects exclude': { catalog: 'assign_project', writes: true },
    'projects list': { catalog: 'list_projects' },
    'projects remove': { catalog: 'remove_project', writes: true },
    'projects result': { catalog: 'show_project_result' },
    'projects rule': { catalog: 'remember_project_rule', writes: true },
    'projects rules': { catalog: 'list_project_rules' },
    'projects show': { catalog: 'get_project' },
    'projects suggest': { catalog: 'suggest_projects' },
    'projects unassign': { catalog: 'unassign_project', writes: true },
    'qonto bank-account': { catalog: 'get_qonto_bank_account' },
    'qonto bank-accounts': { catalog: 'list_qonto_bank_accounts' },
    'qonto clients': { catalog: 'list_qonto_clients' },
    'qonto-export list': { catalog: 'qonto_export_list' },
    'qonto-export search': { catalog: 'qonto_export_search' },
    'qonto-export summary': { catalog: 'qonto_export_summary' },
    'qonto invoice create': { catalog: 'create_outgoing_invoice_draft', writes: true },
    'qonto invoice finalize': { catalog: 'finalize_qonto_invoice', writes: true },
    'qonto invoices': { catalog: 'list_qonto_invoices' },
    'qonto invoice send': { catalog: 'send_qonto_invoice', writes: true },
    'qonto invoice update': { catalog: 'update_qonto_invoice', writes: true },
    'qonto org': { catalog: 'get_qonto_organisation' },
    'qonto statement': { catalog: 'get_qonto_statement' },
    'qonto statements': { catalog: 'list_qonto_statements' },
    'qonto transaction': { catalog: 'get_qonto_transaction' },
    'qonto transactions': { catalog: 'search_qonto_transactions' },
    'reconcile candidates': { catalog: 'suggest_link_candidates' },
    'reconcile document': { catalog: 'match_document_to_store_transaction', writes: true },
    'reconcile open-items': { catalog: 'apply_reconcile_open_items', writes: true },
    'reconcile status': { catalog: 'get_reconciliation_status' },
    'reconcile store': { catalog: 'reconcile_store_batch', writes: true },
    serve: { exempt: 'local-file: runs this instance for its paired devices - a frontend, like mcp and web' },
    'sync match-qonto-paperless': { catalog: 'match_qonto_paperless', writes: true },
    'sync push-paperless-to-qonto': { catalog: 'push_document_to_qonto', writes: true },
    'time add': { catalog: 'add_time_entry', writes: true },
    'time assign': { catalog: 'assign_time_project', writes: true },
    'time bill': { catalog: 'create_invoice_from_time', writes: true },
    'time import': { catalog: 'import_time_csv', writes: true },
    'time list': { catalog: 'list_time_entries' },
    'time remove': { catalog: 'remove_time_entry', writes: true },
    'time report': { catalog: 'time_report' },
    'time start': { catalog: 'start_tracking', writes: true },
    'time status': { catalog: 'current_time_tracking' },
    'time stop': { catalog: 'stop_tracking', writes: true },
    'transactions enrich-amazon': { catalog: 'import_account_file', writes: true },
    'transactions enrich-qonto': { catalog: 'import_account_file', writes: true },
    'transactions import': { catalog: 'import_account_file', writes: true },
    'transactions import-paypal': { catalog: 'import_account_file', writes: true },
    'transactions imports': { catalog: 'list_import_batches' },
    'transactions list': { catalog: 'search_transactions' },
    'transactions search': { catalog: 'search_transactions' },
    'transactions summary': { catalog: 'summarize_transactions' },
    'transactions sync': { catalog: 'sync_transactions', writes: true },
    'transactions undo-import': { catalog: 'undo_import_batch', writes: true },
    'umsatz-aufstellung': { catalog: 'build_revenue_listing' },
    web: { exempt: 'local-file: starts the web server - it runs inside the app anyway' },
    'zve record': { catalog: 'record_zve', writes: true },
    'zve remove': { catalog: 'remove_zve', writes: true },
    'zve suggest': { catalog: 'suggest_zve' },
};

/**
 * The number of gaps the parity table is allowed to have.
 *
 * The ratchet: it is the count at the end of this slice (ADR 0006 step 2d, slice 3). A later
 * slice lowers it. Raising it is a regression — the test below fails when the gap count rises
 * above this constant, so a new CLI command without a row here is a test failure, not a silent
 * hole.
 *
 * Slice 2 closed every gap that is a READ. Slice 3 closed the LOCAL WRITES and the PLANS: the
 * ledger, the demo seed, the config migration, the ESt intake, the decision log, the readiness
 * plan, the Prüfblatt, the annexes, the project suggestion, the three financing calculations, the
 * store reconciliation, the time import, the invoice exports and the deadline reminder.
 *
 * Slice 3b closed the gaps that reach OUT of the app: the mailbox setup, the Paperless resources
 * and the writes that fetch (the field extraction, the duplicates, the Amazon receipts), the INWX
 * invoices, the invoice mail to the customer, the transaction sync, the filing protocol import
 * and the Qonto⇄Paperless match. Two rows became EXEMPT rather than a catalog action: the stored
 * mailbox password and the privacy acknowledgement are the person's own.
 *
 * Slice 3c closed the last seven. The FinTS reads (`fints accounts`, `fints tan-methods`) are
 * catalog reads of the last sync's data. The calls that reach the bank (`fints balance`,
 * `fints transactions`, `fints sync`) point at `request_bank_fetch`, which QUEUES a request the
 * desktop app runs: the bank's TAN is answered inside one call and cannot be resumed, so the app
 * owns the interaction and the agent reads the outcome with `assistant_await_approval`.
 *
 * The one exception is a gap that was HIDDEN behind a wrong row: `sync match-qunto-paperless`
 * pointed at a read-only tool that never did what the command does. The write check (see the
 * `writes` flag above) found it; the honest row was a gap, and now it points at the catalog action
 * that does the write.
 *
 * Slice 4 closed the rows that were EXEMPT without a catalog action behind them. Every command
 * that has a capability can now be named by the action that has it, and the withholding from the
 * agent follows from the action's own facts (person-only, a secret in the input) instead of from a
 * sentence in this table. The new actions: `init_archive_key`, `rotate_archive_key`,
 * `save_mailbox_password`, `manage_elster_pin`, `query_tax_account`, `setup_eric`,
 * `write_deadlines_ics`, `write_recurring_invoices_ics`, `notify_recurring_invoices`. The actions
 * that already existed grew where the command did more than the action: `restore_backup` takes
 * the keys from an identity file or the keyring, `save_eric_home` reports the ERiC in use,
 * `acknowledge_privacy` shows the notice without recording a confirmation.
 *
 * The three rows that stay exempt are the frontend commands: `mcp` starts the very server the agent
 * is talking to, `web` starts the web server that runs inside the app anyway, `serve` runs the
 * instance for its paired devices.
 */
export const MAX_PARITY_GAPS = 0;

/**
 * The exemption category of a row, or `null` when the row is not an exemption.
 *
 * The category is the part before the first colon: `secret: speichert die PIN` → `secret`.
 */
export function parityExemptCategory(entry: ParityEntry): ParityExemptCategory | null {
    if (!('exempt' in entry)) return null;
    const category = entry.exempt.split(':')[0]?.trim() ?? '';
    return (PARITY_EXEMPT_CATEGORIES as readonly string[]).includes(category)
        ? (category as ParityExemptCategory)
        : null;
}

/** The gap rows of the parity table — the commands the agent cannot do (yet). */
export function parityGaps(): string[] {
    return Object.entries(CLI_PARITY)
        .filter(([, entry]) => 'gap' in entry)
        .map(([path]) => path)
        .sort();
}

/**
 * The leaf commands of the real CLI tree.
 *
 * The parity test compares these with the KEYS of `CLI_PARITY`. The tree comes from
 * `main.ts`, so the test enumerates the commands the CLI actually runs.
 */
export function listCliLeaves(): string[] {
    const tree: CliCommandTree = { modules: [...CLI_COMMAND_MODULES] };
    return listCliLeafCommands(tree).map((leaf) => leaf.path);
}
