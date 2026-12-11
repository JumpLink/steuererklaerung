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
 * ## The four kinds of row
 *
 * - `catalog: '<action>'` — the command is covered by a catalog action; the MCP server exposes it
 *   as a GENERATED tool.
 * - `tool: '<name>'` — the command is covered by a hand-written MCP tool.
 * - `exempt: '<category>: <reason>'` — the command is deliberately not exposed to an agent. The
 *   category is one of `secret`, `interactive`, `person-only`, `local-file`.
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
 * writes must not be pointed at a READ-only tool. `zve record` once pointed at `elster_zve`, a
 * tool that only reads the zvE — so the agent could "record" a value and nothing happened. The
 * test compares every row's flag with the target's OWN annotation (a catalog action's `effects`,
 * a tool's `readOnlyHint`), so that mistake fails the build instead of shipping.
 *
 * ## Why the exemptions are categories and not free text
 *
 * A free-text exemption is a loophole: the next command can claim "it is special". A fixed
 * category set makes the exemptions countable and reviewable — a person can ask "how many commands
 * does the agent not get, and why?" and get an answer per category. The four categories are:
 *
 * - `secret` — the command carries a credential (a PIN, a password, a token). A value that passes
 *   through an agent would reach the model provider. Referencing an EXISTING secret is fine.
 * - `interactive` — the command needs a human in the loop (a TAN, a terminal prompt, a wizard).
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
 * - `local-file` is therefore the NARROWEST of the four categories: it covers the commands whose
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
 */
export const PARITY_EXEMPT_CATEGORIES = ['secret', 'interactive', 'person-only', 'local-file'] as const;

/** One exemption category. */
export type ParityExemptCategory = (typeof PARITY_EXEMPT_CATEGORIES)[number];

/** What the MCP server offers for one CLI leaf command. */
export type ParityEntry =
    /** Covered by a catalog action — exposed as a generated MCP tool. */
    | { readonly catalog: string; readonly writes?: boolean }
    /** Covered by a hand-written MCP tool. */
    | { readonly tool: string; readonly writes?: boolean }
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
    'approvals approve': {
        exempt: 'person-only: decide_approval_request - an agent must not approve the writes it queued itself',
    },
    'approvals list': { gap: 'shows the pending approvals - the MCP server has no tool for that' },
    'approvals reject': {
        exempt: 'person-only: decide_approval_request - an agent must not reject the writes it queued itself',
    },
    'approvals show': { gap: 'shows one approval - the MCP server has no tool for that' },
    'backup create': { catalog: 'create_backup', writes: true },
    'backup key init': { exempt: 'secret: generates the archive key and asks for the passphrase' },
    'backup key rotate': { exempt: 'secret: rotates the archive key and asks for the passphrase' },
    'backup list': { catalog: 'list_backups' },
    'backup restore': {
        exempt: 'person-only: restore_backup - it replaces the whole data directory with the content of an archive',
    },
    'belege herkunft': { tool: 'dokument_herkunft' },
    'belege hinzufuegen': { tool: 'paperless_upload_document', writes: true },
    'belege mail-abruf': { tool: 'belege_mail_abrufen', writes: true },
    'belege mail-konfig anzeigen': {
        gap: 'shows the mailbox setup without the password - the MCP server has no tool for the mailbox setup',
    },
    'belege mail-konfig entfernen': {
        gap: 'removes the mailbox setup - the MCP server has no tool for the mailbox setup',
    },
    'belege mail-konfig setzen': {
        gap: 'stores the IMAP server, the folder and the filters - no MCP tool does that',
    },
    'belege mail-passwort loeschen': {
        gap: 'deletes the stored mailbox password - no MCP tool does that',
    },
    'belege mail-passwort speichern': {
        exempt: 'secret: reads the mailbox password from stdin and stores it in the keyring',
    },
    'belege regel-entfernen': { tool: 'dokumentregel_entfernen', writes: true },
    'belege regel-merken': { tool: 'dokumentregel_merken', writes: true },
    'belege regeln': { tool: 'dokumentregeln_list' },
    'belege zuruecknehmen': {
        gap: 'takes a document rule back - the catalog action exists but has no tool',
    },
    'bmf-kurse import': { catalog: 'import_bmf_rates', writes: true },
    'buchungen aufteilen': { tool: 'buchung_aufteilen', writes: true },
    'buchungen aufteilungen': { tool: 'aufteilungen_list' },
    'buchungen bestaetigen': { tool: 'buchung_bestaetigen', writes: true },
    'buchungen erstattung': { tool: 'erstattung_entscheiden', writes: true },
    'buchungen erstattungen': { tool: 'erstattungen_list' },
    'buchungen zu-pruefen': { tool: 'buchungen_zu_pruefen' },
    'camt-export list': {
        gap: 'reads the CAMT file and lists its transactions - the MCP server reads the store, not a CAMT file',
    },
    'camt-export search': {
        gap: 'reads the CAMT file and searches its transactions - the MCP server reads the store, not a CAMT file',
    },
    'camt-export summary': {
        gap: 'reads the CAMT file and totals it - the MCP server reads the store, not a CAMT file',
    },
    'check-apis': { gap: 'checks whether the APIs are reachable - no MCP tool does that' },
    'commands list': { gap: 'shows the command journal - the MCP server has no tool for it' },
    'commands show': { gap: 'shows one journal row - the MCP server has no tool for it' },
    'config add-entity': { catalog: 'update_entity', writes: true },
    'config init': { catalog: 'update_entity', writes: true },
    'config migrate': {
        gap: 'assembles the manifest from the seven legacy config files - the MCP server has no migration action',
    },
    'config remove-entity': { catalog: 'remove_entity', writes: true },
    'config rename-entity': { catalog: 'update_entity', writes: true },
    'config show': { gap: 'shows the configuration - the MCP server has no tool for it' },
    'config validate': { gap: 'validates the configuration - the MCP server has no tool for it' },
    'contacts add': { catalog: 'save_contact', writes: true },
    'contacts list': { tool: 'list_contacts' },
    'contacts remove': { catalog: 'remove_contact', writes: true },
    'contracts abgleich': { tool: 'contracts_match' },
    'contracts archivieren': { tool: 'contracts_archive', writes: true },
    'contracts buchung': { tool: 'contracts_link_transaction', writes: true },
    'contracts dokument': { tool: 'contracts_link_document', writes: true },
    'contracts fristen': { tool: 'contracts_deadlines' },
    'contracts liste': { tool: 'contracts_list' },
    'contracts speichern': { tool: 'contracts_save', writes: true },
    'contracts vorschlag': { tool: 'contracts_suggest_from_document' },
    'contracts zeigen': { tool: 'contracts_get' },
    'demo seed': { gap: 'builds the demo workspace - the MCP server has no tool for it' },
    'elster aufgabebilanz export': { gap: 'exports the EÜR annex as a file - no MCP tool writes that file' },
    'elster aufgabebilanz report': { catalog: 'aufgabebilanz_report' },
    'elster crosscheck': { tool: 'elster_cross_checks' },
    'elster datenschutz': { gap: 'confirms the privacy notices - the catalog action is person-only' },
    'elster eric': { gap: 'sets up the ERiC installation - no MCP tool does that' },
    'elster est generate-xml': { gap: 'builds the ELSTER XML - no MCP tool writes that file' },
    'elster est intake-entlastung': { catalog: 'save_est_jahr', writes: true },
    'elster est intake-haushalt': {
        gap: 'writes the household into the child-year rows - no catalog action does that',
    },
    'elster est intake-kinderbetreuung': {
        gap: 'writes the child care into the child-year rows - no catalog action does that',
    },
    'elster est intake-lohnersatz': { catalog: 'save_est_jahr', writes: true },
    'elster est pruefblatt': { gap: 'writes the review sheet as PDF - no MCP tool writes that file' },
    'elster est report': { catalog: 'est_report' },
    'elster est validate-eric': { gap: 'validates against ERiC - no MCP tool does that' },
    'elster euer generate-xml': { gap: 'builds the ELSTER XML - no MCP tool writes that file' },
    'elster euer report': { tool: 'elster_euer_report' },
    'elster euer validate-eric': { gap: 'validates against ERiC - no MCP tool does that' },
    'elster explain': { tool: 'elster_explain_figure' },
    'elster feststellung generate-xml': { gap: 'builds the ELSTER XML - no MCP tool writes that file' },
    'elster feststellung report': { tool: 'elster_feststellung_datenblatt' },
    'elster feststellung validate-eric': { gap: 'validates against ERiC - no MCP tool does that' },
    'elster filing record-web': { tool: 'record_web_filing', writes: true },
    'elster gewst generate-xml': { gap: 'builds the ELSTER XML - no MCP tool writes that file' },
    'elster gewst report': { tool: 'elster_gewst_report' },
    'elster gewst validate-eric': { gap: 'validates against ERiC - no MCP tool does that' },
    'elster kontoabfrage': { exempt: 'secret: asks the tax office and needs the ELSTER PIN' },
    'elster lock': { tool: 'elster_lock_period', writes: true },
    'elster pin': { exempt: 'secret: stores the ELSTER PIN in the keyring' },
    'elster reclassify': { gap: 'shows the decision log - the MCP server has no tool for it' },
    'elster setup': { gap: 'sets up the ERiC installation - no MCP tool does that' },
    'elster signoff revoke': { tool: 'revoke_signoff', writes: true },
    'elster signoff sign': {
        exempt: 'person-only: sign_off_filing - the sign-off is the person’s own declaration',
    },
    'elster signoff status': { tool: 'elster_signoff_status' },
    'elster snapshot': { tool: 'create_filing_snapshot', writes: true },
    'elster stammdaten': { tool: 'elster_stammdaten' },
    'elster steuerkonto': { gap: 'shows the tax account - the MCP server has no tool for it' },
    'elster submit': {
        exempt: 'person-only: submit_filing - the submission to ELSTER is the person’s own',
    },
    'elster uste generate-xml': { gap: 'builds the ELSTER XML - no MCP tool writes that file' },
    'elster uste report': { tool: 'elster_uste_report' },
    'elster uste validate-eric': { gap: 'validates against ERiC - no MCP tool does that' },
    'elster ustva generate-xml': { gap: 'builds the ELSTER XML - no MCP tool writes that file' },
    'elster ustva report': { catalog: 'ustva_report' },
    'elster ustva validate-eric': { gap: 'validates against ERiC - no MCP tool does that' },
    'elster wizard': { gap: 'plans the return - the MCP server has no tool for it' },
    'filing attach-doc': { tool: 'attach_filing_document', writes: true },
    'filing detach-doc': { tool: 'detach_filing_document', writes: true },
    'filing docs': { tool: 'list_filing_documents' },
    'filing import-protokoll': {
        gap: 'parses the filing protocols from PDFs and records them - the catalog records a filing but does not parse a PDF',
    },
    'filing list': { tool: 'list_filings' },
    'filing record': { tool: 'record_filing', writes: true },
    'filing remove': { tool: 'remove_filing', writes: true },
    'finanzierung bedarf': { gap: 'computes the financing need - the MCP server has no tool for it' },
    'finanzierung darlehen': { gap: 'computes a repayment schedule - the MCP server has no tool for it' },
    'finanzierung haushalt': { gap: 'computes the household budget - the MCP server has no tool for it' },
    'finanzierung mix': { gap: 'computes a mix of financings - the MCP server has no tool for it' },
    'finanzierung szenario': { gap: 'computes the scenarios - the MCP server has no tool for it' },
    'finanzierung tragbar': { gap: 'computes the affordability - the MCP server has no tool for it' },
    'finanzierung unterlagen': { gap: 'computes the documents needed - the MCP server has no tool for it' },
    'fints accounts': { gap: 'lists the bank accounts - no MCP tool reads the bank accounts' },
    'fints balance': { gap: 'asks the bank for the balance - no MCP tool asks the bank for the balance' },
    'fints statements': { tool: 'dms_apply_fints_statements', writes: true },
    'fints sync': {
        gap: 'synchronizes the TAN methods, the accounts and the BPD/UPD with the bank - no MCP tool does that',
    },
    'fints tan-methods': { gap: 'lists the TAN methods - no MCP tool does that' },
    'fints transactions': {
        gap: 'asks the bank for the transactions of an account - no MCP tool does that',
    },
    'frei-verfuegbar': { tool: 'frei_verfuegbar' },
    'fristen ics': {
        exempt: 'local-file: writes the calendar file the person subscribes to; the deadlines themselves are readable via list_open_items and list_upcoming_deadlines',
    },
    'fristen notify': { gap: 'writes a desktop notification - no MCP tool does that' },
    'hinweise liste': { tool: 'hinweise_list' },
    'hinweise ok': { tool: 'hinweise_ok', writes: true },
    'invoices e-rechnung lesen': { tool: 'invoices_e_rechnung_lesen' },
    'invoices inwx download': {
        gap: 'downloads the INWX invoice PDFs into a local directory - no MCP tool talks to the provider',
    },
    'invoices inwx import': {
        gap: 'imports the INWX invoices into Paperless with the LLM extraction - no MCP tool talks to the provider',
    },
    'invoices inwx list': {
        gap: 'lists the INWX invoices of the provider - no MCP tool talks to the provider',
    },
    'invoices inwx update': {
        gap: 'updates the Paperless documents with fresh provider metadata - no MCP tool talks to the provider',
    },
    'invoices recurring create': { catalog: 'create_recurring_invoice_draft', writes: true },
    'invoices recurring due': { catalog: 'list_due_recurring_invoices' },
    // The CLI prints the draft; the agent tool really sends it - and asks for approval first.
    'invoices recurring email': { catalog: 'send_recurring_invoice_email' },
    'invoices recurring ics': {
        exempt: 'local-file: writes the calendar file the person subscribes to; the recurring schedules themselves are readable via list_recurring_schedules and list_due_recurring_invoices',
    },
    'invoices recurring list': { catalog: 'list_recurring_schedules' },
    'invoices recurring notify': {
        exempt: 'local-file: shows a desktop notification; the same due list is readable via list_due_recurring_invoices',
    },
    'invoices recurring reconcile': { catalog: 'reconcile_recurring_invoices', writes: true },
    'invoices recurring set-project': { catalog: 'save_schedule', writes: true },
    'invoices self cancel': { tool: 'invoices_cancel', writes: true },
    'invoices self caps': { tool: 'invoices_capabilities' },
    'invoices self create': { tool: 'invoices_create_draft', writes: true },
    'invoices self delete': { tool: 'invoices_delete_draft', writes: true },
    'invoices self doppelzahlung': { tool: 'invoices_doppelzahlung_list' },
    'invoices self doppelzahlung-entscheiden': { tool: 'invoices_doppelzahlung_decide', writes: true },
    'invoices self finalize': { tool: 'invoices_finalize', writes: true },
    'invoices self forderungen': { tool: 'forderungen_list' },
    'invoices self list': { tool: 'invoices_list' },
    'invoices self mahnung': { tool: 'forderungen_mahnung_versandt', writes: true },
    'invoices self mark-paid': { tool: 'invoices_mark_paid', writes: true },
    'invoices self pdf': { gap: 'writes the invoice as PDF - no MCP tool writes that file' },
    'invoices self projekt': { tool: 'invoices_project_set', writes: true },
    'invoices self show': { tool: 'invoices_get' },
    'invoices self suggest-paid': { tool: 'invoices_suggest_paid' },
    'invoices self xml': { gap: 'writes the invoice as XML - no MCP tool writes that file' },
    'laufende-kosten entscheiden': { tool: 'laufende_kosten_entscheiden', writes: true },
    'laufende-kosten liste': { tool: 'laufende_kosten_list' },
    'ledger import': {
        gap: 'folds the NDJSON store into the SQLite ledger - the MCP server has no ledger import action',
    },
    'ledger init': {
        gap: 'seeds the ledger schema and the chart of accounts - the MCP server has no ledger init action',
    },
    'ledger status': { gap: 'shows the state of the store - the MCP server has no tool for it' },
    mcp: { gap: 'starts the MCP server - it runs inside the app anyway' },
    'paperless classify-documents': { catalog: 'classify_documents', writes: true },
    'paperless correspondent': { gap: 'shows one correspondent - the MCP server has no tool for it' },
    'paperless correspondents': { tool: 'paperless_list_correspondents' },
    'paperless custom-field': { gap: 'shows one custom field - the MCP server has no tool for it' },
    'paperless custom-fields': { gap: 'lists the custom fields - the MCP server has no tool for it' },
    'paperless document': { tool: 'paperless_get_document' },
    'paperless documents': { tool: 'paperless_search_documents' },
    'paperless document-type': { gap: 'shows one document type - the MCP server has no tool for it' },
    'paperless document-types': { tool: 'paperless_list_document_types' },
    'paperless extract-invoice-fields-incoming': {
        gap: 'extracts the invoice fields of the incoming invoices via the LLM - no catalog action does the extraction',
    },
    'paperless extract-invoice-fields-outgoing': {
        gap: 'extracts the invoice fields of the outgoing invoices via the LLM - no catalog action does the extraction',
    },
    'paperless find-duplicates-incoming': {
        gap: 'merges the duplicate incoming invoices - no catalog action does the merge',
    },
    'paperless find-duplicates-outgoing': {
        gap: 'merges the duplicate outgoing invoices - no catalog action does the merge',
    },
    'paperless import-amazon': {
        gap: 'uploads the Amazon receipt PDFs scoped by the orders CSV - no catalog action takes the two files',
    },
    'paperless mail-account': { gap: 'shows one mail account - the MCP server has no tool for it' },
    'paperless mail-accounts': { gap: 'lists the mail accounts - the MCP server has no tool for it' },
    'paperless mail-rule': { gap: 'shows one mail rule - the MCP server has no tool for it' },
    'paperless mail-rules': { gap: 'lists the mail rules - the MCP server has no tool for it' },
    'paperless processed-mail': { gap: 'lists the processed mail - the MCP server has no tool for it' },
    'paperless processed-mail-item': { gap: 'shows one processed mail - the MCP server has no tool for it' },
    'paperless review-metadata': { catalog: 'review_document_metadata', writes: true },
    'paperless setup-fields': { gap: 'creates the fields in Paperless - the MCP server has no tool for it' },
    'paperless tag': { gap: 'shows one tag - the MCP server has no tool for it' },
    'paperless tags': { tool: 'paperless_list_tags' },
    'paperless task': { tool: 'paperless_get_processing_status' },
    'paperless trash': { gap: 'moves a document to the trash - the MCP server has no tool for it' },
    'paperless update': { tool: 'paperless_update_document', writes: true },
    'paperless upload': { tool: 'paperless_upload_document', writes: true },
    'paperless zuordnung': { gap: 'shows the assignment of a receipt - the MCP server has no tool for it' },
    'projects add': { catalog: 'add_project', writes: true },
    'projects assign': { tool: 'projekt_zuordnen', writes: true },
    'projects edit': { catalog: 'update_project', writes: true },
    'projects exclude': { tool: 'projekt_zuordnen', writes: true },
    'projects list': { gap: 'lists the projects - the MCP server has no tool for it' },
    'projects remove': { catalog: 'remove_project', writes: true },
    'projects result': { tool: 'projekt_ergebnis' },
    'projects rule': { catalog: 'remember_project_rule', writes: true },
    'projects rules': { gap: 'shows the project rules - the MCP server has no tool for it' },
    'projects show': { gap: 'shows one project - the MCP server has no tool for it' },
    'projects suggest': { gap: 'suggests projects - the MCP server has no tool for it' },
    'projects unassign': { catalog: 'unassign_project', writes: true },
    'qonto bank-account': { gap: 'shows one account - the MCP server has no tool for it' },
    'qonto bank-accounts': { tool: 'qonto_get_account_summary' },
    'qonto clients': { gap: 'lists the Qonto clients - the MCP server has no tool for it' },
    'qonto-export list': {
        gap: 'reads the Qonto XLS export and lists its transactions - no MCP tool reads that file',
    },
    'qonto-export search': {
        gap: 'reads the Qonto XLS export and searches its transactions - no MCP tool reads that file',
    },
    'qonto-export summary': {
        gap: 'reads the Qonto XLS export and totals it - no MCP tool reads that file',
    },
    'qonto invoice create': { tool: 'create_outgoing_invoice_draft', writes: true },
    'qonto invoice finalize': { tool: 'qonto_finalize_invoice', writes: true },
    'qonto invoices': { gap: 'lists the Qonto invoices - the MCP server has no tool for it' },
    'qonto invoice send': { gap: 'sends a Qonto invoice - the MCP server has no tool for it' },
    'qonto invoice update': { gap: 'updates a Qonto invoice - the MCP server has no tool for it' },
    'qonto org': { gap: 'shows the Qonto organisation - the MCP server has no tool for it' },
    'qonto statement': { gap: 'shows one Qonto statement - the MCP server has no tool for it' },
    'qonto statements': { gap: 'lists the Qonto statements - the MCP server has no tool for it' },
    'qonto transaction': { tool: 'qonto_get_transaction' },
    'qonto transactions': { tool: 'qonto_search_transactions' },
    'reconcile candidates': { tool: 'suggest_link_candidates' },
    'reconcile document': { tool: 'match_document_to_store_transaction', writes: true },
    'reconcile open-items': { tool: 'dms_apply_reconcile_open_items', writes: true },
    'reconcile status': { tool: 'get_reconciliation_status' },
    'reconcile store': { gap: 'reconciles the store - the MCP server has no tool for it' },
    'sync match-qonto-paperless': {
        gap: 'matches Qonto transactions with Paperless, imports the unmatched attachments and updates the matched ones - no MCP tool writes that',
    },
    'sync push-paperless-to-qonto': { tool: 'push_document_to_qonto', writes: true },
    'time add': { catalog: 'add_time_entry', writes: true },
    'time assign': { catalog: 'assign_time_project', writes: true },
    'time bill': { catalog: 'create_invoice_from_time', writes: true },
    'time import': {
        gap: 'imports the legacy tracker CSV into time entries - the catalog has no CSV import action',
    },
    'time list': { gap: 'lists the time entries - the MCP server has no tool for it' },
    'time remove': { catalog: 'remove_time_entry', writes: true },
    'time report': { gap: 'summarises the time entries - the MCP server has no tool for it' },
    'time start': { catalog: 'start_tracking', writes: true },
    'time status': { gap: 'shows the running time tracking - the MCP server has no tool for it' },
    'time stop': { catalog: 'stop_tracking', writes: true },
    'transactions enrich-amazon': { catalog: 'import_account_file', writes: true },
    'transactions enrich-qonto': { catalog: 'import_account_file', writes: true },
    'transactions import': { catalog: 'import_account_file', writes: true },
    'transactions import-paypal': { catalog: 'import_account_file', writes: true },
    'transactions imports': { catalog: 'list_import_batches' },
    'transactions list': { tool: 'transactions_search' },
    'transactions search': { tool: 'transactions_search' },
    'transactions summary': { tool: 'transactions_summary' },
    'transactions sync': {
        gap: 'pulls the new transactions of every source into the store - the MCP server has no sync action',
    },
    'transactions undo-import': { catalog: 'undo_import_batch', writes: true },
    'umsatz-aufstellung': {
        gap: 'builds the revenue listing for an entity and year - the catalog has no Umsatzaufstellung read',
    },
    web: { gap: 'starts the web server - it runs inside the app anyway' },
    'zve record': { catalog: 'record_zve', writes: true },
    'zve remove': { catalog: 'remove_zve', writes: true },
    'zve suggest': { catalog: 'suggest_zve' },
};

/**
 * The number of gaps the parity table is allowed to have.
 *
 * The ratchet: it is the count at the end of this slice (ADR 0006 step 2b). A later slice lowers
 * it. Raising it is a regression — the test below fails when the gap count rises above this
 * constant, so a new CLI command without a row here is a test failure, not a silent hole.
 *
 * The one exception is a gap that was HIDDEN behind a wrong row: `sync match-qonto-paperless`
 * pointed at a read-only tool that never did what the command does. The write check (see the
 * `writes` flag above) found it; the honest row is a gap, and the count says so.
 */
export const MAX_PARITY_GAPS = 106;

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
