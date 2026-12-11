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
 * - `local-file` — the command reads or writes a file the person picks (an import, an export, a
 *   backup). The path is the person's, not the agent's.
 *
 * ## The ratchet
 *
 * `MAX_PARITY_GAPS` is the number of gaps at the end of this slice. Later slices LOWER it. It is
 * never raised: a new CLI command that lands without a row here fails the test, and raising the
 * constant to make the test pass would turn the ratchet off.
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
    | { readonly catalog: string }
    /** Covered by a hand-written MCP tool. */
    | { readonly tool: string }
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
        exempt: 'interactive: die Freigabe will eine PIN und ein Terminal - das entscheidet die Person',
    },
    'approvals list': { gap: 'zeigt die offenen Freigaben - es gibt nichts zu tun' },
    'approvals reject': {
        exempt: 'interactive: die Freigabe will eine PIN und ein Terminal - das entscheidet die Person',
    },
    'approvals show': { gap: 'zeigt eine Freigabe - es gibt nichts zu tun' },
    'backup create': { exempt: 'local-file: schreibt ein Backup in ein Verzeichnis der Wahl' },
    'backup key init': { exempt: 'secret: erzeugt einen Archivschluessel und fragt die Passphrase ab' },
    'backup key rotate': { exempt: 'secret: rotiert den Archivschluessel und fragt die Passphrase ab' },
    'backup list': { exempt: 'local-file: liest das Backup-Verzeichnis der Wahl' },
    'backup restore': { exempt: 'local-file: spielt ein Backup in das Datenverzeichnis zurueck' },
    'belege herkunft': { tool: 'dokument_herkunft' },
    'belege hinzufuegen': { tool: 'paperless_upload_document' },
    'belege mail-abruf': { tool: 'belege_mail_abrufen' },
    'belege mail-konfig anzeigen': { exempt: 'secret: zeigt die IMAP-Zugangsdaten des Posteingangs' },
    'belege mail-konfig entfernen': { exempt: 'secret: entfernt die IMAP-Zugangsdaten des Posteingangs' },
    'belege mail-konfig setzen': { exempt: 'secret: speichert das IMAP-Passwort des Posteingangs' },
    'belege mail-passwort loeschen': { exempt: 'secret: entfernt das Passwort des Posteingangs' },
    'belege mail-passwort speichern': { exempt: 'secret: speichert das Passwort des Posteingangs' },
    'belege regel-entfernen': { tool: 'dokumentregel_entfernen' },
    'belege regel-merken': { tool: 'dokumentregel_merken' },
    'belege regeln': { tool: 'dokumentregeln_list' },
    'belege zuruecknehmen': {
        gap: 'nimmt eine Belegregel zurueck - das gibt es als Katalog-Aktion, aber ohne Werkzeug',
    },
    'bmf-kurse import': { catalog: 'import_bmf_rates' },
    'buchungen aufteilen': { tool: 'buchung_aufteilen' },
    'buchungen aufteilungen': { tool: 'aufteilungen_list' },
    'buchungen bestaetigen': { tool: 'buchung_bestaetigen' },
    'buchungen erstattung': { tool: 'erstattung_entscheiden' },
    'buchungen erstattungen': { tool: 'erstattungen_list' },
    'buchungen zu-pruefen': { tool: 'buchungen_zu_pruefen' },
    'camt-export list': { exempt: 'local-file: exportiert die CAMT-Umsaetze in eine Datei der Wahl' },
    'camt-export search': { exempt: 'local-file: exportiert die CAMT-Umsaetze in eine Datei der Wahl' },
    'camt-export summary': { exempt: 'local-file: exportiert die CAMT-Umsaetze in eine Datei der Wahl' },
    'check-apis': { gap: 'prueft die Erreichbarkeit der Schnittstellen - es gibt nichts zu tun' },
    'commands list': { gap: 'zeigt das Kommando-Journal - es gibt nichts zu tun' },
    'commands show': { gap: 'zeigt eine Journalzeile - es gibt nichts zu tun' },
    'config add-entity': { catalog: 'update_entity' },
    'config init': { catalog: 'update_entity' },
    'config migrate': { exempt: 'local-file: migriert die Konfiguration im Verzeichnis der Wahl' },
    'config remove-entity': { catalog: 'remove_entity' },
    'config rename-entity': { catalog: 'update_entity' },
    'config show': { gap: 'zeigt die Konfiguration - es gibt nichts zu tun' },
    'config validate': { gap: 'prueft die Konfiguration - es gibt nichts zu tun' },
    'contacts add': { catalog: 'save_contact' },
    'contacts list': { tool: 'list_contacts' },
    'contacts remove': { catalog: 'remove_contact' },
    'contracts abgleich': { tool: 'contracts_match' },
    'contracts archivieren': { tool: 'contracts_archive' },
    'contracts buchung': { tool: 'contracts_link_transaction' },
    'contracts dokument': { tool: 'contracts_link_document' },
    'contracts fristen': { tool: 'contracts_deadlines' },
    'contracts liste': { tool: 'contracts_list' },
    'contracts speichern': { tool: 'contracts_save' },
    'contracts vorschlag': { tool: 'contracts_suggest_from_document' },
    'contracts zeigen': { tool: 'contracts_get' },
    'demo seed': { gap: 'baut den Demo-Workspace auf - es gibt nichts zu tun' },
    'elster aufgabebilanz export': { gap: 'exportiert die Anlage-EUeR als Datei - das ist ein Dateischreibvorgang' },
    'elster aufgabebilanz report': { catalog: 'aufgabebilanz_report' },
    'elster crosscheck': { tool: 'elster_cross_checks' },
    'elster datenschutz': { gap: 'bestaetigt die Datenschutz-Hinweise - es gibt nichts zu tun' },
    'elster eric': { gap: 'richtet die ERiC-Installation ein - das ist ein Dateischreibvorgang' },
    'elster est generate-xml': { gap: 'erzeugt die ELSTER-XML - das ist ein Dateischreibvorgang' },
    'elster est intake-entlastung': { catalog: 'save_est_jahr' },
    'elster est intake-haushalt': { gap: 'schreibt den Haushalt in das Kind-Jahr - das kann kein Katalog-Tool' },
    'elster est intake-kinderbetreuung': {
        gap: 'schreibt die Kinderbetreuung in das Kind-Jahr - das kann kein Katalog-Tool',
    },
    'elster est intake-lohnersatz': { catalog: 'save_est_jahr' },
    'elster est pruefblatt': { gap: 'schreibt das Pruefblatt als PDF - das ist ein Dateischreibvorgang' },
    'elster est report': { catalog: 'est_report' },
    'elster est validate-eric': { gap: 'validiert gegen ERiC - es gibt nichts zu tun' },
    'elster euer generate-xml': { gap: 'erzeugt die ELSTER-XML - das ist ein Dateischreibvorgang' },
    'elster euer report': { tool: 'elster_euer_report' },
    'elster euer validate-eric': { gap: 'validiert gegen ERiC - es gibt nichts zu tun' },
    'elster explain': { tool: 'elster_explain_figure' },
    'elster feststellung generate-xml': { gap: 'erzeugt die ELSTER-XML - das ist ein Dateischreibvorgang' },
    'elster feststellung report': { tool: 'elster_feststellung_datenblatt' },
    'elster feststellung validate-eric': { gap: 'validiert gegen ERiC - es gibt nichts zu tun' },
    'elster filing record-web': { tool: 'record_web_filing' },
    'elster gewst generate-xml': { gap: 'erzeugt die ELSTER-XML - das ist ein Dateischreibvorgang' },
    'elster gewst report': { tool: 'elster_gewst_report' },
    'elster gewst validate-eric': { gap: 'validiert gegen ERiC - es gibt nichts zu tun' },
    'elster kontoabfrage': { exempt: 'interactive: fragt das Steuerkonto ab und braucht die ELSTER-PIN' },
    'elster lock': { tool: 'elster_lock_period' },
    'elster pin': { exempt: 'secret: speichert die ELSTER-PIN im Schluesselbund' },
    'elster reclassify': { gap: 'zeigt den Entscheidungs-Log - es gibt nichts zu tun' },
    'elster setup': { gap: 'richtet die ERiC-Installation ein - das ist ein Dateischreibvorgang' },
    'elster signoff revoke': { tool: 'revoke_signoff' },
    'elster signoff sign': { exempt: 'person-only: sign_off_filing - die Freigabe braucht die PIN der Person' },
    'elster signoff status': { tool: 'elster_signoff_status' },
    'elster snapshot': { tool: 'create_filing_snapshot' },
    'elster stammdaten': { tool: 'elster_stammdaten' },
    'elster steuerkonto': { gap: 'zeigt das Steuerkonto - es gibt nichts zu tun' },
    'elster submit': { exempt: 'person-only: submit_filing - die Einreichung braucht die PIN der Person' },
    'elster uste generate-xml': { gap: 'erzeugt die ELSTER-XML - das ist ein Dateischreibvorgang' },
    'elster uste report': { tool: 'elster_uste_report' },
    'elster uste validate-eric': { gap: 'validiert gegen ERiC - es gibt nichts zu tun' },
    'elster ustva generate-xml': { gap: 'erzeugt die ELSTER-XML - das ist ein Dateischreibvorgang' },
    'elster ustva report': { catalog: 'ustva_report' },
    'elster ustva validate-eric': { gap: 'validiert gegen ERiC - es gibt nichts zu tun' },
    'elster wizard': { gap: 'plant die Steuererklaerung - es gibt nichts zu tun' },
    'filing attach-doc': { tool: 'attach_filing_document' },
    'filing detach-doc': { tool: 'detach_filing_document' },
    'filing docs': { tool: 'list_filing_documents' },
    'filing import-protokoll': { exempt: 'local-file: liest die Filing-Protokolle aus PDF-Dateien der Wahl' },
    'filing list': { tool: 'list_filings' },
    'filing record': { tool: 'record_filing' },
    'filing remove': { tool: 'remove_filing' },
    'finanzierung bedarf': { gap: 'rechnet den Finanzierungsbedarf - es gibt nichts zu tun' },
    'finanzierung darlehen': { gap: 'rechnet einen Tilgungsplan - es gibt nichts zu tun' },
    'finanzierung haushalt': { gap: 'rechnet den Haushalt - es gibt nichts zu tun' },
    'finanzierung mix': { gap: 'rechnet eine Finanzierungsmischung - es gibt nichts zu tun' },
    'finanzierung szenario': { gap: 'rechnet Szenarien - es gibt nichts zu tun' },
    'finanzierung tragbar': { gap: 'rechnet die Tragbarkeit - es gibt nichts zu tun' },
    'finanzierung unterlagen': { gap: 'rechnet die Unterlagen - es gibt nichts zu tun' },
    'fints accounts': { gap: 'listet die Konten - es gibt nichts zu tun' },
    'fints balance': { gap: 'fragt den Kontosaldo ab - es gibt nichts zu tun' },
    'fints statements': { tool: 'dms_plan_fints_statements' },
    'fints sync': { exempt: 'interactive: der Kontosync wartet auf die TAN-Bestaetigung - die bestaetigt die Person' },
    'fints tan-methods': { gap: 'listet die TAN-Verfahren - es gibt nichts zu tun' },
    'fints transactions': { gap: 'listet die Kontoumsaetze - es gibt nichts zu tun' },
    'frei-verfuegbar': { tool: 'frei_verfuegbar' },
    'fristen ics': { exempt: 'local-file: schreibt einen ICS-Kalender in eine Datei der Wahl' },
    'fristen notify': { gap: 'schreibt eine Desktop-Benachrichtigung - das ist ein Dateischreibvorgang' },
    'hinweise liste': { tool: 'hinweise_list' },
    'hinweise ok': { tool: 'hinweise_ok' },
    'invoices e-rechnung lesen': { tool: 'invoices_e_rechnung_lesen' },
    'invoices inwx download': { exempt: 'local-file: laedt die INWX-Umsaetze herunter - es gibt nichts zu tun' },
    'invoices inwx import': { exempt: 'local-file: importiert die INWX-Umsaetze - es gibt nichts zu tun' },
    'invoices inwx list': { exempt: 'local-file: liest die INWX-Umsaetze - es gibt nichts zu tun' },
    'invoices inwx update': { exempt: 'local-file: importiert die INWX-Umsaetze - es gibt nichts zu tun' },
    'invoices recurring create': { catalog: 'create_recurring_invoice_draft' },
    'invoices recurring due': { gap: 'listet die faelligen Rechnungen - es gibt nichts zu tun' },
    'invoices recurring email': { gap: 'versendet eine Mail - es gibt nichts zu tun' },
    'invoices recurring ics': { exempt: 'local-file: schreibt einen ICS-Kalender in eine Datei der Wahl' },
    'invoices recurring list': { gap: 'listet die wiederkehrenden Rechnungen - es gibt nichts zu tun' },
    'invoices recurring notify': { gap: 'schreibt eine Desktop-Benachrichtigung - das ist ein Dateischreibvorgang' },
    'invoices recurring reconcile': { catalog: 'reconcile_recurring_invoices' },
    'invoices recurring set-project': { catalog: 'save_schedule' },
    'invoices self cancel': { tool: 'invoices_cancel' },
    'invoices self caps': { tool: 'invoices_capabilities' },
    'invoices self create': { tool: 'invoices_create_draft' },
    'invoices self delete': { tool: 'invoices_delete_draft' },
    'invoices self doppelzahlung': { tool: 'invoices_doppelzahlung_list' },
    'invoices self doppelzahlung-entscheiden': { tool: 'invoices_doppelzahlung_decide' },
    'invoices self finalize': { tool: 'invoices_finalize' },
    'invoices self forderungen': { tool: 'forderungen_list' },
    'invoices self list': { tool: 'invoices_list' },
    'invoices self mahnung': { tool: 'forderungen_mahnung_versandt' },
    'invoices self mark-paid': { tool: 'invoices_mark_paid' },
    'invoices self pdf': { gap: 'schreibt die Rechnung als PDF - das ist ein Dateischreibvorgang' },
    'invoices self projekt': { tool: 'invoices_project_set' },
    'invoices self show': { tool: 'invoices_get' },
    'invoices self suggest-paid': { tool: 'invoices_suggest_paid' },
    'invoices self xml': { gap: 'schreibt die Rechnung als XML - das ist ein Dateischreibvorgang' },
    'laufende-kosten entscheiden': { tool: 'laufende_kosten_entscheiden' },
    'laufende-kosten liste': { tool: 'laufende_kosten_list' },
    'ledger import': { exempt: 'local-file: importiert das Datenverzeichnis - das ist ein Dateischreibvorgang' },
    'ledger init': { exempt: 'local-file: legt das Datenverzeichnis an - das ist ein Dateischreibvorgang' },
    'ledger status': { gap: 'zeigt den Zustand des Datenverzeichnisses - es gibt nichts zu tun' },
    mcp: { gap: 'startet den MCP-Server - der laeuft ohnehin ueber die App' },
    'paperless classify-documents': { tool: 'record_classification' },
    'paperless correspondent': { gap: 'zeigt einen Korrespondenzpartner - es gibt nichts zu tun' },
    'paperless correspondents': { tool: 'paperless_list_correspondents' },
    'paperless custom-field': { gap: 'zeigt ein eigenes Feld - es gibt nichts zu tun' },
    'paperless custom-fields': { gap: 'listet die eigenen Felder - es gibt nichts zu tun' },
    'paperless document': { tool: 'paperless_get_document' },
    'paperless documents': { tool: 'paperless_search_documents' },
    'paperless document-type': { gap: 'zeigt einen Dokumenttyp - es gibt nichts zu tun' },
    'paperless document-types': { tool: 'paperless_list_document_types' },
    'paperless extract-invoice-fields-incoming': { exempt: 'interactive: fragt die Rechnungsfelder interaktiv ab' },
    'paperless extract-invoice-fields-outgoing': { exempt: 'interactive: fragt die Rechnungsfelder interaktiv ab' },
    'paperless find-duplicates-incoming': { exempt: 'interactive: fragt die Duplikate interaktiv ab' },
    'paperless find-duplicates-outgoing': { exempt: 'interactive: fragt die Duplikate interaktiv ab' },
    'paperless import-amazon': { exempt: 'local-file: importiert Amazon-Belege aus Dateien der Wahl' },
    'paperless mail-account': { gap: 'zeigt ein Mail-Konto - es gibt nichts zu tun' },
    'paperless mail-accounts': { gap: 'listet die Mail-Konten - es gibt nichts zu tun' },
    'paperless mail-rule': { gap: 'zeigt eine Mail-Regel - es gibt nichts zu tun' },
    'paperless mail-rules': { gap: 'listet die Mail-Regeln - es gibt nichts zu tun' },
    'paperless processed-mail': { gap: 'listet die verarbeitete Post - es gibt nichts zu tun' },
    'paperless processed-mail-item': { gap: 'zeigt einen verarbeiteten Post - es gibt nichts zu tun' },
    'paperless review-metadata': { exempt: 'interactive: fragt die Beleg-Metadaten interaktiv ab' },
    'paperless setup-fields': { gap: 'legt die Felder in Paperless an - es gibt nichts zu tun' },
    'paperless tag': { gap: 'zeigt ein Schlagwort - es gibt nichts zu tun' },
    'paperless tags': { tool: 'paperless_list_tags' },
    'paperless task': { tool: 'paperless_get_processing_status' },
    'paperless trash': { gap: 'verschiebt ein Dokument in den Papierkorb - es gibt nichts zu tun' },
    'paperless update': { tool: 'paperless_update_document' },
    'paperless upload': { tool: 'paperless_upload_document' },
    'paperless zuordnung': { gap: 'zeigt die Zuordnung eines Belegs - es gibt nichts zu tun' },
    'projects add': { catalog: 'add_project' },
    'projects assign': { tool: 'projekt_zuordnen' },
    'projects edit': { catalog: 'update_project' },
    'projects exclude': { tool: 'projekt_zuordnen' },
    'projects list': { gap: 'listet die Projekte - es gibt nichts zu tun' },
    'projects remove': { catalog: 'remove_project' },
    'projects result': { tool: 'projekt_ergebnis' },
    'projects rule': { catalog: 'remember_project_rule' },
    'projects rules': { gap: 'zeigt die Projektregeln - es gibt nichts zu tun' },
    'projects show': { gap: 'zeigt ein Projekt - es gibt nichts zu tun' },
    'projects suggest': { gap: 'schlaegt Projekte vor - es gibt nichts zu tun' },
    'projects unassign': { catalog: 'unassign_project' },
    'qonto bank-account': { gap: 'zeigt ein Konto - es gibt nichts zu tun' },
    'qonto bank-accounts': { tool: 'qonto_get_account_summary' },
    'qonto clients': { gap: 'listet die Qonto-Kunden - es gibt nichts zu tun' },
    'qonto-export list': { exempt: 'local-file: exportiert die Qonto-Umsaetze in eine Datei der Wahl' },
    'qonto-export search': { exempt: 'local-file: exportiert die Qonto-Umsaetze in eine Datei der Wahl' },
    'qonto-export summary': { exempt: 'local-file: exportiert die Qonto-Umsaetze in eine Datei der Wahl' },
    'qonto invoice create': { tool: 'create_outgoing_invoice_draft' },
    'qonto invoice finalize': { tool: 'qonto_finalize_invoice' },
    'qonto invoices': { gap: 'listet die Qonto-Rechnungen - es gibt nichts zu tun' },
    'qonto invoice send': { gap: 'versendet eine Qonto-Rechnung - es gibt nichts zu tun' },
    'qonto invoice update': { gap: 'aktualisiert eine Qonto-Rechnung - es gibt nichts zu tun' },
    'qonto org': { gap: 'zeigt die Qonto-Organisation - es gibt nichts zu tun' },
    'qonto statement': { gap: 'zeigt einen Qonto-Auszug - es gibt nichts zu tun' },
    'qonto statements': { gap: 'listet die Qonto-Auszuege - es gibt nichts zu tun' },
    'qonto transaction': { tool: 'qonto_get_transaction' },
    'qonto transactions': { tool: 'qonto_search_transactions' },
    'reconcile candidates': { tool: 'suggest_link_candidates' },
    'reconcile document': { tool: 'match_document_to_store_transaction' },
    'reconcile open-items': { tool: 'dms_plan_reconcile_open_items' },
    'reconcile status': { tool: 'get_reconciliation_status' },
    'reconcile store': { gap: 'gleicht das Datenverzeichnis ab - es gibt nichts zu tun' },
    'sync match-qonto-paperless': { tool: 'suggest_link_candidates' },
    'sync push-paperless-to-qonto': { tool: 'push_document_to_qonto' },
    'time add': { catalog: 'add_time_entry' },
    'time assign': { catalog: 'assign_time_project' },
    'time bill': { catalog: 'create_invoice_from_time' },
    'time import': { exempt: 'local-file: importiert Zeiteintraege aus einer Datei der Wahl' },
    'time list': { gap: 'listet die Zeiteintraege - es gibt nichts zu tun' },
    'time remove': { catalog: 'remove_time_entry' },
    'time report': { gap: 'summarisiert die Zeit - es gibt nichts zu tun' },
    'time start': { catalog: 'start_tracking' },
    'time status': { gap: 'zeigt die laufende Zeit - es gibt nichts zu tun' },
    'time stop': { catalog: 'stop_tracking' },
    'transactions enrich-amazon': { exempt: 'local-file: importiert eine Amazon-Datei aus dem Verzeichnis der Wahl' },
    'transactions enrich-qonto': { exempt: 'local-file: importiert eine Qonto-Datei aus dem Verzeichnis der Wahl' },
    'transactions import': { exempt: 'local-file: importiert eine CAMT-Datei aus dem Verzeichnis der Wahl' },
    'transactions import-paypal': { exempt: 'local-file: importiert eine PayPal-Datei aus dem Verzeichnis der Wahl' },
    'transactions imports': { gap: 'listet die Import-Charge - es gibt nichts zu tun' },
    'transactions list': { tool: 'transactions_search' },
    'transactions search': { tool: 'transactions_search' },
    'transactions summary': { tool: 'transactions_summary' },
    'transactions sync': {
        exempt: 'interactive: der Kontosync wartet auf die TAN-Bestaetigung - die bestaetigt die Person',
    },
    'transactions undo-import': { gap: 'nimmt einen Import zurueck - es gibt nichts zu tun' },
    'umsatz-aufstellung': { exempt: 'local-file: schreibt die Umsatzaufstellung als CSV/PDF in eine Datei der Wahl' },
    web: { gap: 'startet den Webserver - der laeuft ohnehin ueber die App' },
    'zve record': { tool: 'elster_zve' },
    'zve remove': { tool: 'elster_zve' },
    'zve suggest': { tool: 'elster_zve' },
};

/**
 * The number of gaps the parity table is allowed to have.
 *
 * The ratchet: it is the count at the end of this slice (ADR 0006 step 2b). A later slice lowers
 * it. Raising it is a regression — the test below fails when the gap count rises above this
 * constant, so a new CLI command without a row here is a test failure, not a silent hole.
 */
export const MAX_PARITY_GAPS = 84;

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
