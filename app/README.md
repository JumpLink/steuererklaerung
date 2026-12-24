# steuererklaerung — CLI

CLI for a self-service accounting pipeline — Qonto, Paperless-NGX, FinTS and
ELSTER. TypeScript runs on **GJS via the gjsify toolchain** — gjsify ships build · run · tsc ·
format · lint · install, so no Node/ts-node is needed for the project itself.

## Setup

```bash
npm install -g @gjsify/cli   # one-time: bootstrap the gjsify toolchain (the only npm touch)
gjsify install               # from the repo root — installs deps from gjsify-lock.json, no npm
cp app/.env.example app/.env
```

Edit `app/.env` with your credentials (see `.env.example`). Day-to-day everything runs through
`gjsify run <script>` (e.g. `gjsify run check`, `gjsify run build:gjs`, `gjsify run test`) — see the
CI workflow for the full node-free flow.

## Config

All configuration lives in a single **`steuererklaerung.json`** (version 1 manifest, gitignored — it
holds real account keys + tax IDs). It folds the former split files (`sync-config.json`,
`fints-config.json`, `elster-config*.json`, `est-config*.json`, `recurring-invoices.json` and the
old entity registry) into one document: a top-level `version`, `app` (assistant + MCP), `paperless`
(the former sync-config payload) and `fints`, plus an `entities[]` array where each firm carries its
inline `elster` / `est` / `recurring` sections and its `dms` / `invoicing` back-ends. Secrets stay in
`.env` (FinTS PIN via `FINTS_PIN_*`, API keys); the BMF exchange rates stay in the separate
`bmf-umrechnungskurse.json`. The redacted template is **`steuererklaerung.example.json`** — copy it to
`steuererklaerung.json` and fill in your data. `steuer import_bmf_rates --year 2026` loads the official rates;
when the BMF website refuses the download, save the CSV in a browser and pass it with `--csv <file>`.

Entity selection is `--entityId <id>` (`--entity <id>` on the hand-written commands). An unknown id is refused
with the list of known ones; a command that does not require it falls back to the first business entity. `STEUER_WORKSPACE` can point at a manifest outside the current
directory; the former per-file env overrides (`SYNC_CONFIG`, `ELSTER_CONFIG`, `EST_CONFIG`,
`FINTS_CONFIG`, `BUCHHALTUNG_RECURRING`) and the `--config` / `--est-config` flags are gone.

**Where the files live.** Run from a directory that already holds a `steuererklaerung.json` (or a
pre-rename `buchhaltung.json`) and that file is used, exactly as before — the developer case, and
the case for every existing installation. Only when there is nothing to find does the app fall back
to the XDG locations, `~/.config/steuererklaerung/steuererklaerung.json` for the manifest and
`~/.local/share/steuererklaerung/transactions-data/` for the store, ledger and built-in DMS. That
fallback is what makes the installed app usable at all: launched from the GNOME overview its working
directory is `/` or `$HOME`, where the old lookup found nothing and reported "kein Manifest
gefunden". `STEUER_WORKSPACE` and `TRANSACTIONS_DATA_DIR` still override everything.

**Starting from nothing:** `steuer apply_entity_setup --draft '{"name": "Muster GbR", "kind": "gbr"}'`
writes the first manifest (creating the directory if needed), and further entities into an existing one.
`update_entity` and `remove_entity` maintain the registry —
removal is guarded by the GoBD lock and un-lists the entity without deleting any of its data.

**First-time upgrade** from the old split files: run `steuer config_migrate` once — it assembles the v1
manifest, writes a timestamped `steuererklaerung.json.bak-<ts>` backup and **never deletes or modifies**
the source files.

**Coming from the old name.** The project was called `buchhaltung` before it was renamed to
`steuererklaerung`. If your workspace still holds a `buchhaltung.json`, it is READ unchanged: the
new name wins when both exist, otherwise the old file is used and the app prints one notice naming
both paths. Nothing is moved, copied or rewritten — writes go back into the same file it read, so
there is never a second, half-filled manifest. Adopt the new name whenever you like with
`mv buchhaltung.json steuererklaerung.json`; the way back is the reverse `mv`. The pre-rename
environment variables `BUCHHALTUNG_WORKSPACE` and `BH_DEMO` are honoured as well (the current names
are `STEUER_WORKSPACE` and `STEUER_DEMO`). Not affected by the rename, and therefore untouched: the
transaction store (`transactions-data/`), the SQLite ledger (`ledger.db`) and `.env` — none of them
ever carried the project name.

| Command | Description |
|---------|-------------|
| `apply_entity_setup` | Add an entity: `--draft '{"name": …, "id": …, "kind": "einzelunternehmen\|gbr\|privat", "accounts": [...]}'`. Only the name is required; without an `id` one is derived from it. |
| `update_entity` | Change the display name, kind or accounts: `--id <id> --patch '{"name": …}'`. The id stays, because bookings and receipts carry it. |
| `remove_entity` | Un-list an entity (GoBD-guarded; transactions, receipts and filings are kept). |
| `config_migrate [--dryRun]` | Assemble `steuererklaerung.json` v1 from the legacy config files (backup written, originals kept). `--dryRun` previews the merged manifest without writing anything. |
| `validate_config` | Load + schema-validate the manifest, report problems. |
| `show_config [--entityId <id>]` | Print the resolved config with secrets redacted (one entity, or the whole manifest). |
| `check_apis` | Whether Paperless, Qonto, INWX and FinTS answer; `ok` in the answer is the verdict. |

## Commands

### Actions (generated from the catalog)

Every action of the catalog is also a command, named exactly like the action — `steuer
list_outgoing_invoices --entityId jumplink` is the MCP tool `list_outgoing_invoices`. `steuer --help`
lists the actions by group; `steuer <action> --help` shows every field. They sit beside the
German commands below, which are being replaced area by area
([plan](../docs/agents/cli-from-catalog.md)).

- **Flags are the input fields**, camelCase as in the schema; a scalar array repeats the flag
  (`--tags a --tags b`), an object or an array of objects takes JSON. `--input <json>|-|@file`
  passes the whole input; explicit flags win. The schema validates, nothing else does.
- **Output** is the action's answer as indented JSON on stdout; errors go to stderr. **Exit
  codes:** `0` done, `1` the action failed, `2` the input did not validate, `3` refused.
- **The person is at the terminal.** There is no approval queue; an action that needs approval or
  is destructive asks `y/N` (`--yes` answers it; no terminal and no `--yes` → exit `3`, nothing
  runs). Person-only actions are offered. A write lands in the command journal with origin `cli`.
- **A secret** (PIN, password, token) is never a flag and never taken inside `--input`: it is
  asked for without echo, or read from standard input with `--stdin <field>`.

### Qonto

Reads (organisation, bank accounts, transactions, statements, clients, invoices) and drafts. The
environment is selected via `QONTO_ENV=production` or `QONTO_ENV=staging`; set prefixed credentials in
`.env` (see Credentials).

| Command | Description |
|---------|-------------|
| `get_qonto_organisation` | The organisation; `--includeExternalAccounts` |
| `list_qonto_bank_accounts` · `get_qonto_bank_account --id <id>` | The bank accounts |
| `search_qonto_transactions` | Transactions of one account: `--bankAccountId` or `--iban`, else the default account; `--settledAtFrom`, `--settledAtTo`, `--side`, `--withAttachments` |
| `get_qonto_transaction --transactionId <id>` | One transaction with its attachments |
| `list_qonto_statements` · `get_qonto_statement --id <id>` | The statements; `--bankAccountIds`, `--ibans`, `--periodFrom`, `--periodTo` |
| `list_qonto_clients` | The customers |
| `list_qonto_invoices` | The outgoing invoices; `--status draft\|unpaid\|paid\|…` |
| `create_outgoing_invoice_draft --input @spec.json` | Create a **draft** through the entity's invoicing back-end; `--entityId`, `--dryRun` |
| `update_qonto_invoice --invoiceId <id> --input @spec.json` | Update a draft in place (items fully replaced); `--dryRun` |
| `finalize_qonto_invoice --invoiceId <id>` | Issue a draft for good (**irreversible**). Preview without `--confirm` |
| `send_qonto_invoice --invoiceId <id> --to … --subject … --body …` | Email a finalized invoice; `--copyToSelf false`. Preview without `--confirm` |
| `cancel_qonto_invoice` | Cancel an open invoice with a credit note. Preview without `--confirm` |

**Creating an invoice** (`create_outgoing_invoice_draft`): the spec is a JSON file with a `client` and an
`invoice` object. Creation routes through the entity's **pluggable invoicing back-end**
(`invoicing.type` in `steuererklaerung.json`, same switch as the recurring drafts and the DMS) — pick
it with `--entityId <id>` (default: the workspace's Qonto config). The client is **found or created by
name** (existing clients are reused). The invoice is always a **draft** (editable in Qonto, not sent): a
person reviews it, and `finalize_qonto_invoice` issues it.
With automatic numbering enabled, omit `number` — Qonto assigns the final `RE-YYYY-MM###` on
finalize (drafts carry a `…-PROFORMA` placeholder). VAT rate accepts percent (`19`) or decimal
(`0.19`); `due_date` is computed from `issue_date` + `payment_terms_days` (default 15) if omitted.
A field the spec does not know is refused. Keep spec files with amounts **out of git** (privacy boundary).

```jsonc
{
  "client": {
    "kind": "company",                 // company | individual | freelancer
    "name": "Example GmbH",
    "currency": "EUR", "locale": "de",
    "billing_address": { "street_address": "Musterweg 1", "city": "Musterstadt", "zip_code": "12345", "country_code": "DE" }
  },
  "invoice": {
    "issue_date": "2026-06-12", "payment_terms_days": 15, "currency": "EUR",
    "iban": "DE00…",                   // own IBAN the customer pays to (required)
    "performance_start_date": "2026-06-01", "performance_end_date": "2026-06-12",
    "header": "Sehr geehrte…", "footer": "Vielen Dank!",
    "items": [
      { "title": "Programmierung", "description": "Detail…\n• Punkt", "quantity": 3, "unit": "Stunden", "unit_price": 100, "vat_rate": 19 }
    ]
  }
}
```
Run `create_outgoing_invoice_draft --input @spec.json --dryRun` first to print the resolved client and
payload, then without `--dryRun` to create the draft.

### Wiederkehrende Ausgangsrechnungen

Reminders for recurring outgoing invoices (e.g. the yearly hosting bills) plus one-click draft
creation. **Nothing is sent automatically** — the system reminds you and lets you create the
draft from the app; you review + send it. Qonto's own API cannot schedule recurring
invoices, so the schedule + reminder logic lives here; the *creation* back-end is pluggable per
entity (`invoicing.type` in `steuererklaerung.json`): `qonto` drafts via the client-invoices API,
`self` creates the invoice locally (own numbering + PDF + XRechnung — see the next section).

The schedules live in each entity's **`recurring`** section of `steuererklaerung.json` (gitignored — real
customers + amounts; see the redacted `steuererklaerung.example.json`). Each entry has a customer, line
items, an interval, the next service period + due date, and the last issued invoice (which advances
the schedule).

| Command | Description |
|---------|-------------|
| `list_recurring_schedules` | All schedules with status (overdue · due-soon · upcoming); `--entityId`, `--today` |
| `list_due_recurring_invoices` | Only overdue + soon-due (the reminder view); `--leadDays <days>` overrides the per-schedule window |
| `create_recurring_invoice_draft --id <id>` | Create a **draft** for one schedule, then advance it. `--dryRun` prints the payload; `--advance false` keeps the schedule unchanged |
| `write_recurring_invoices_ics --out <file>` | A subscribable `.ics` reminder feed (VEVENT + VALARM) — subscribe in GNOME Calendar / phone for active push notifications |
| `notify_recurring_invoices` | A desktop notification about what is due; `--printOnly` only prints it |
| `preview_recurring_invoice_email --id <id>` | The mail for the schedule's last issued invoice; `--templateId`. Nothing is sent |
| `send_recurring_invoice_email --id <id> --to <address> --digest <digest>` | Send exactly that mail with the PDF attached; `to` and `digest` come from the preview. Asks first |
| `reconcile_recurring_invoices --entityId <e>` | Pull the last invoice of each schedule onto the back-end's (final number after finalizing; the replacement after a cancel). `--dryRun` writes nothing; also runs when the desktop app loads the Rechnungen tab |
| `set_schedule_project --id <id> --entityId <e> --projectId <pid\|null>` | Attach a schedule to a project of the same customer (`null` detaches). `--dryRun` validates only |

Examples: `gjsify run start list_due_recurring_invoices` · `gjsify run start create_recurring_invoice_draft --id musterkunde-example-com --dryRun`

### Ausgangsrechnungen einer Entität

For an entity with `invoicing.type: "self"`, invoices are created, numbered and archived locally
under German law: a **fortlaufende Rechnungsnummer** is assigned only at *finalize* (Festschreiben),
after which the invoice is immutable (GoBD) and corrections happen via a **Storno**. Finalize
renders a DIN-5008 PDF + an EN-16931 **XRechnung** (CII) and archives both content-addressed in the
entity's DMS. The §14 issuer identity (name, address, Steuernummer **or** USt-IdNr., optional
`kleinunternehmer`, bank details) lives in `invoicing.self.issuer` in `steuererklaerung.json` (see
`steuererklaerung.example.json`). The same commands work for an entity that bills through Qonto, as far as
its back-end supports them (`get_invoice_capabilities`). All of them take `--entityId <id>`.

| Command | Description |
|---------|-------------|
| `get_invoice_capabilities` | The entity's back-end and what it supports |
| `list_outgoing_invoices` | Issued invoices (newest first); `--status draft\|open\|paid\|cancelled` |
| `get_outgoing_invoice --id <id>` | One invoice in detail |
| `save_outgoing_invoice_draft --input @draft.json` | Create a **draft** from `{ "input": { contactId?\|recipient?, issueDate, items[] } }`; `--projectId` assigns it, `--withTime '{"hourlyRate": 90, "vatRate": 0.19}'` appends the project's open hours |
| `delete_outgoing_invoice_draft --id <id>` | Delete a **draft** (finalized invoices are corrected via a storno) |
| `finalize_outgoing_invoice --id <id>` | Festschreiben: assign the number, freeze, render + archive PDF & XRechnung (**irreversible**) |
| `outgoing_invoice_pdf --id <id> --outputPath <file>` | Write the invoice PDF |
| `outgoing_invoice_xml --id <id> --outputPath <file>` | Write the XRechnung XML |
| `mark_outgoing_invoice_paid --id <id>` | Mark an open invoice paid; `--txId` links the settling transaction, `--paidAt YYYY-MM-DD` |
| `cancel_outgoing_invoice --id <id>` | Cancel via a storno counter-invoice; `--reason` |
| `suggest_paid_invoices --id <id>` | Suggest the bank transaction that settled this invoice |
| `get_invoice_project` · `set_invoice_project` · `clear_invoice_project` | The project an invoice is assigned to |
| `list_duplicate_payments` | Credits that look like a double / excess payment + open refunds; `--year` |
| `decide_duplicate_payment --txId <tx>` | Decide one with exactly one of `--istDoppelzahlung`, `--inOrdnung`, `--andereRechnung <id>`, `--rueckzahlung <txId>`, `--rueckzahlungExtern <YYYY-MM-DD>` |
| `get_invoices_overview` | One picture of an entity's invoicing: what was sent, when and to whom (issued but never sent comes first), the next recurring invoices, recorded time and drafts still to bill, and invoices the bank shows as paid while the back-end says unpaid |
| `list_receivables` | Open outgoing invoices by age, per-customer payment behaviour (mean / worst / trend), Mahnstufe and presumed Verjährung. With `--invoiceId <id>` also the reminder draft (`--stage 1`–`3`, default the next) — sends NOTHING |
| `mark_reminder_sent --invoiceId <id> --stage <n>` | Record that YOU sent that stage; `--today` is the day it went out |

Example: `gjsify run start list_outgoing_invoices --entityId soleprop --status open`. The reminders and the
per-entity back-end are also surfaced in the web UI under **Einstellungen → Rechnungsstellung**.

### Eingehende E-Rechnungen lesen (ohne KI)

`read_e_invoice --path <file>` reads an incoming **XRechnung** (CII or UBL XML) or a **ZUGFeRD/Factur-X** PDF
(the XML attached to it is extracted in plain TypeScript; the XML wins over the PDF text) and classifies it
per §14 UStG as *E-Rechnung* or *sonstige Rechnung* with a German reason line. The answer holds seller and
buyer, number, dates, lines (50 unless `--maxLines` asks for more), VAT per rate, totals, the guideline ID and
warnings. The same reader fills the fields in the Paperless extraction/import path and on upload to the
built-in DMS — no AI call for an e-invoice. Sources and guideline URNs: `docs/references/tax-sources.md`,
section „§14 UStG — E-Rechnung".

Example: `gjsify run start read_e_invoice --path rechnung.pdf | jq .classification`

### Rechnungen von INWX

`list_inwx_invoices`, `download_inwx_invoices --outputPath <dir>`, `import_inwx_invoices` (into Paperless) and
`update_inwx_invoices` (fresh metadata) take `--from`, `--to` and, except the list, `--ids`; the last two also
`--dryRun` and `--skipExtraction`.

### paperless

Paperless-NGX: read API, setup resources, enrich documents (invoice extraction), find duplicates. Requires `PAPERLESS_BASE_URL` and `PAPERLESS_API_TOKEN`. The `paperless` section of `steuererklaerung.json` (the former sync-config) is used by setup and by extract/duplicates; see **Paperless config** below.

| Action | Description |
|------------|-------------|
| `search_paperless_documents` | List or search documents: `--query`, `--documentType`, `--documentTypeId`, `--correspondentId`, `--tagIds`, `--page`, `--pageSize` |
| `get_paperless_document --documentId <id>` | One document with its text and fields. `get_paperless_document_assignment --id <id>` says which Paperless rule probably set its values. |
| `upload_paperless_document --filePath <file>` | Upload a file with its metadata; `get_paperless_task --taskId <uuid>` reads what became of an upload |
| `update_paperless_document --documentId <id>` | Change only the given fields: `--title`, `--documentTypeId`, `--correspondentId`, `--created`, `--tagIds`, `--customFields '{"data_scope": "privat"}'` |
| `trash_paperless_document --id <id>` | Move a document to the Paperless trash |
| `list_paperless_document_types`, `…_correspondents`, `…_tags`, `…_custom_fields` | The lists with their ids. One entry: `get_paperless_document_type`, `…_correspondent`, `…_tag`, `…_custom_field` with `--id` |
| `list_paperless_mail_accounts`, `…_mail_rules`, `…_processed_mail` | What the mail fetcher of Paperless does; `list_paperless_processed_mail --ruleId <id>` for one rule. One entry: `get_paperless_mail_account`, `…_mail_rule`, `…_processed_mail_item` with `--id` |
| `setup_paperless_fields` | Create the document types, custom fields and tags whose id is 0 in the config and write the ids into the `paperless` section of `steuererklaerung.json`. Run once after first setup. |
| `review_document_metadata` | Let the configured LLM correct title, correspondent, document type, date and tags; invoices also get their invoice fields. `--dryRun`, `--force`, `--from`, `--to`, `--documentTypeIds`, `--limit`, `--query`. Default: only documents without the tag `ki-uberarbeitet`. |
| `classify_documents` | Let the LLM choose the document type: `--unclassified`, `--documentTypeId`, `--documentIds`, `--onlyWrong`, `--limit`, `--dryRun` |
| `extract_incoming_invoice_fields`, `extract_outgoing_invoice_fields` | Let the LLM read the invoice fields from the text (default: Claude on your subscription; see `LLM_PROVIDER`/`LLM_MODEL`). Only documents that lack some of them; `--force` for all. `--from`, `--to` (YYYY-MM-DD) take the payment or invoice date, `--dryRun` writes nothing. |
| `find_duplicate_invoices --direction incoming` | Invoices that are in Paperless more than once (same sender, number, amount and date), one `group` line each; `outgoing` for the ones you sent |
| `merge_duplicate_invoices --direction incoming --groups '<group>'` | Merge the named groups: the fields go into the document that stays, the others to the trash. Asks first; `--yes` in a script. |
| `import_amazon_receipts --docDir <dir> --csvPath <csv>` | Upload Amazon invoices, business or private by the order CSV. `--dryRun`, `--uploadOnly` |

Ctrl-C stops the four LLM actions; what they wrote so far stays. Version 0.1 comes without the
built-in AI and refuses them.

### sync

Synchronize data **between** services (e.g. Qonto ↔ Paperless).

| Subcommand | Description |
|------------|--------------|
| `match_qonto_paperless` | Match Qonto transactions with Paperless, import unmatched attachments, update matched. `--dryRun` lists what it would do. Options: `--bankAccountId`, `--iban`, `--from`, `--to`. |
| `push_document_to_qonto` | Upload a Paperless document as the receipt of its Qonto transaction: `--paperlessDocumentId`, or `--all` for every document Qonto lacks (`--settledFrom`, `--settledTo`, `--limit`, `--dryRun`). |

#### Recommended flow (Belege zu Paperless → KI-Felder → Duplikate)

1. **Paperless vorbereiten** (einmalig):  
   `gjsify run start setup_paperless_fields` – erstellt Document Types, Custom Fields und Tags in Paperless und schreibt die IDs in den `paperless`-Abschnitt von `steuererklaerung.json`.

2. **Belege von Qonto nach Paperless übertragen** (interaktiv oder automatisch):  
   `gjsify run start match_qonto_paperless` – lädt nicht zugeordnete Anhänge in Paperless, setzt Dokumenttyp und verknüpft Qonto-Transaktionen.  
   **Doppelte Belege:** Wenn eine Qonto-Transaktion mehrere Anhänge mit gleichem Inhalt (unterschiedliche Dateinamen) hat, kann dasselbe Paperless-Dokument mehreren Transaktionen zugeordnet werden. Beim Verknüpfen prüft die CLI daher: Nur wenn der Transaktionsbetrag zum Rechnungsbetrag des Dokuments passt, wird die Qonto-Transaktion eingetragen – sonst wird übersprungen (Auto-Modus) bzw. gewarnt (interaktiv). So bleibt die richtige Zuordnung auch bei doppelten Belegen erhalten.

3. **Rechnungsfelder per KI ergänzen** (nur Dokumente ohne Tag „ki-uberarbeitet“):  
   `gjsify run start extract_incoming_invoice_fields` (optional: `extract_outgoing_invoice_fields`).  
   Alternativ: `review_document_metadata` – prüft Metadaten (Titel, Korrespondent, Dokumenttyp, Datum) für alle Dokumente und wendet bei Rechnungstypen automatisch die Rechnungs-Felder-Extraktion an. Mit `--from`, `--to`, `--limit` etc. einschränkbar.

4. **Duplikate finden und zusammenführen:**  
   `gjsify run start find_duplicate_invoices --direction incoming` zeigt die Gruppen, `merge_duplicate_invoices --direction incoming --groups '<group>'` führt die genannten zusammen.

**Paperless config:** Paperless resources are configured in the **`paperless`** section of `steuererklaerung.json` (the former `sync-config.json`; redacted template in `steuererklaerung.example.json`). IDs may be 0; run `setup_paperless_fields` to create the resources in Paperless and fill the IDs. Keys: `document_type_ids` (incoming_invoice, outgoing_invoice), `custom_field_ids` (qonto_*, invoice_*, invoice_currency for Rechnungswährung in ISO 4217), `tag_ids` (qonto_import, ai_reviewed, irrelevant, school, finance, server_infrastructure). Tag `irrelevant` = documents to review/remove; `school` = school-related; `finance` = finance-related; `server_infrastructure` = server-infrastructure-related. Optional: `own_correspondent_ids` (array of correspondent IDs that represent your own company; the AI uses this to avoid setting you as correspondent on invoices – for incoming invoices the correspondent is the sender, for outgoing the customer), `exclude_tag_ids` (tag IDs whose documents are out of business scope, e.g. the per-person "* Privat" tags — hidden from the DMS view), `preferred_language` (`"de"` or `"en"`, default `"de"`, for AI prompts in `review_document_metadata`).

### elster

ELSTER-Tools (z. B. USt-VA-XML für den Upload in Mein ELSTER). Konfiguration: der `elster`-Abschnitt der jeweiligen Entität in `steuererklaerung.json` (Vorlage: `steuererklaerung.example.json`); die Entität per `--entityId <id>` wählen. Optional `ELSTER_TAX_NUMBER` in `.env`.

Ausgabe ist JSON; jedes Kommando heißt wie die Aktion und wie das MCP-Tool. Für private Entitäten gibt es dieselben Kommandos mit `est`.

| Kommando | Beschreibung |
|----------|--------------|
| `ustva_report` | Die USt-VA eines Zeitraums (`--year`, `--quarter` oder `--month`), mit den Belegen, die eingeflossen sind (Ausgangsrechnungen mit `qonto_settled_at`, Eingangsrechnungen mit Datum im Zeitraum): Netto, USt und Vorsteuer je Beleg. Rechnungen in anderer Währung werden zum BMF-Monatskurs umgerechnet; fehlt der Kurs, steht der Beleg unter `missingBmfRates` und nicht in der Summe. **Ein Beleg, mehrere Qonto-Transaktionen:** Paperless speichert nur eine Transaktion pro Dokument, die Betragsprüfung kann dann eine Abweichung melden; der Rechnungsbetrag für die USt-VA bleibt richtig. |
| `euer_report` | **Anlage-EÜR-Jahresaggregat** auf **Cash-Basis** (Zufluss-/Abflussprinzip, §11 EStG): Einnahmen/Ausgaben netto je `accounting_category` (SKR03), Gewinn, USt-Zahllast und die Kennzahlen zum Eintragen in Mein ELSTER. **Zwei Wege** über `--by`: **`transactions`** (Voreinstellung) summiert **jede Bankbuchung** und kategorisiert sie aus dem verknüpften Beleg oder per Regel; **unklassifizierte Buchungen werden als echte Lücken ausgewiesen**. `documents` summiert die Paperless-Rechnungen mit Zahldatum. ⚠ Die Kz-Zuordnung ist Best-Effort — vor Abgabe prüfen. |
| `uste_report`, `gewst_report`, `feststellung_report`, `est_report` | Die übrigen Jahreserklärungen aus denselben Buchungen. |
| `write_filing_xml` | Schreibt ein Formular als XML-Datei (`--form ustva\|euer\|uste\|gewst\|feststellung\|est`, `--outputPath`). Bei der USt-VA ist das die Datei für den **XML-Import in Mein ELSTER**; die Jahreserklärungen importiert das Portal nicht, ihre Datei ist die ERiC-Fassung. Fehlen Pflichtangaben oder ein BMF-Kurs, bricht das Kommando ab und nennt die Belege. |
| `write_pruefblatt` | Das Prüf-Datenblatt eines Formulars als PDF: Zeile für Zeile, zum Vergleichen oder Eintippen. |
| `generate_<formular>_xml`, `validate_<formular>_eric` | Das XML als Antwort, und die Prüfung mit der lokalen ERiC-Bibliothek (ohne Versand, ohne PIN; `--xmlPath` prüft eine vorhandene Datei). Eine nicht bestandene und eine nicht mögliche Prüfung enden mit Exit-Code 1. |
| `read_eric_status` | Die gefundene ERiC-Laufzeit (Release und Bibliotheksversion) und Warnungen: veraltetes ERiC, fehlende Plugins je Formular und Jahr. Die Warnungen blockieren nichts. |
| `est_intake_entlastung`, `est_intake_haushalt`, `est_intake_kinderbetreuung`, `est_intake_lohnersatz` | Angaben zur privaten Einkommensteuer in die Konfiguration schreiben. `--dryRun` zeigt nur, was geschrieben würde. |

**USt-VA ohne Paperless:** Nutzt die Entität kein Paperless (integriertes DMS), wird die USt-VA aus den **Buchungen** gerechnet (EÜR-Zeilen des Zeitraums nach Zahlungsdatum, mit verknüpften Erstattungen und Splitteilen) — dieselbe Grundlage wie die USt-Jahreserklärung. Ohne § 13b und steuerfreie Umsätze. ERiC-Prüfung aller Erklärungen aus den Demodaten: `app/dev/eric-demo-check.sh` (siehe `app/elster/README.md`).

#### Absenden-Workflow (Snapshot → Freigabe → Übermittlung)

**Voraussetzungen für den Versand** (nicht für die lokale Validierung): eine **ELSTER-Zertifikatsdatei** (`.pfx`/`.p12` — dieselbe, mit der man sich bei Mein ELSTER anmeldet; Pfad in `keystore_path`, PIN separat) UND eine **eigene 5-stellige Hersteller-ID** (`hersteller_id`) + `datenlieferant`. Die Hersteller-ID ist im **Entwicklerbereich von elster.de** kostenlos zu beantragen — ohne sie (Platzhalter `00000`) lehnt der ELSTER-Server die Übermittlung ab (`610101297`, „DatenTeil konnte nicht gelesen werden"). Zertifikat und PIN werden nie im Klartext gespeichert; die native ERiC-Lib ist nutzerseitig (`ERIC_HOME`) und wird nie mitgeliefert.

Die eigentliche **Übermittlung an ELSTER** läuft über eine bewusst abgesicherte Kette (jeder Schritt ist ein eigenes Kommando; Formulartyp `--formType ustva\|euer\|uste\|gewst\|feststellung\|est`):

1. **`compute_cross_checks`** — Querprüfungen (ΣUSt-VA↔USt-Jahr, Steuerkonto↔USt, EÜR↔Feststellung, Vollständigkeit, USt-Verprobung). Muss sauber sein.
2. **`create_filing_snapshot`** — friert eine **unveränderliche** Kopie der erzeugten ELSTER-XML + Kennzahlen + Querprüfungs-Befund + einen **Input-Fingerprint** ein. Ändern sich danach die zugrunde liegenden Daten, gilt der Snapshot als *veraltet* (`stale`) und muss neu erfasst werden. `validate_filing_snapshot` prüft ihn lokal mit ERiC und markiert ihn als `validated`.
3. **`sign_off_filing`** — die **ausdrückliche Freigabe**, an den Snapshot-Fingerprint gebunden; sie wird automatisch ungültig, sobald die Daten driften. `read_signoff_status` zeigt das **Abgabe-Gate** (`unlocked` + Blocker).
4. **`submit_filing`** — übermittelt den freigegebenen Snapshot **byte-identisch** via ERiC. `--mode test` ist die Probe (`<Testmerker>` → am Clearing-House verworfen). `check_submit_readiness` zeigt nur die Bereitschaftsleiter, ohne zu senden. Ein **Echt-Versand** (`--mode live --allowLive`) fragt immer nach der PIN und verlangt zusätzlich: den neuesten Snapshot, volles Freigabe-Gate, einen zuvor validierten (test-first) Snapshot, keinen bereits gesendeten Snapshot (kein Doppel-Versand) und eine verfügbare ERiC-Bibliothek. Die PIN wird nur für den Aufruf genutzt und **nie gespeichert**; die native ERiC-Lib ist nutzerseitig (`ERIC_HOME`) und wird nie mitgeliefert.

### Fristen und Einreichungen

**`fristen`** — die „Was ist als Nächstes zu tun?"-Übersicht in drei Schichten: **Offene Posten**
(Paperless-Dokumente mit `payment_status=offen`), **Offene Steuerzahlungen** (eingereichte, aber
noch nicht überwiesene Beträge aus dem Einreichungs-Register, mit geschätzter Fälligkeit: USt-VA
= Regelfrist der Voranmeldung §18 Abs. 1 UStG; USt-Jahr = 1 Monat nach Eingang §18 Abs. 4 UStG;
GewSt/ESt = laut Bescheid; Wochenenden → Montag §108 Abs. 3 AO, Feiertage nicht modelliert) und
**Kommende Steuertermine** (Regelfristen aus den `elster`-/`est`-Configs, inkl. privater ESt).
Optionen: `--json`, `--ics <datei>` (Kalender-Export inkl. Zahlungs-Fristen).

**Betriebsaufgabe:** `aufgabebilanz_report --year` antwortet mit Aufgabebilanz + Übergangsgewinn;
`aufgabebilanz_export --year --outputPath <verzeichnis>` schreibt die Anlagen zur Feststellungserklärung für eine
Finanzamts-Rückfrage als PDF **und** Markdown (ohne `--outputPath` unter `exports/`, das Verzeichnis wird angelegt):
`1-aufgabegewinn-<jahr>` (je Wirtschaftsgut gemeiner Wert, Restbuchwert, Übernehmer, Behandlung;
Aufgabekosten; Aufteilung je Gesellschafter; Sperrfrist-Hinweis bei Realteilung),
`2-aufgabebilanz-<jahr>` (Aktiva/Passiva zum Stichtag), `3-uebergangsgewinn-<jahr>`. Jedes Dokument
trägt Entität, Steuernummer, Stichtag und „Anlage zur Feststellungserklärung <Jahr>". Das PDF nutzt
denselben Cairo/Pango-Weg wie die Prüf-Datenblätter, braucht also keine zusätzliche
Abhängigkeit; die Dokumente bleiben wie alle Steuerdokumente deutsch. Die Dateien enthalten echte
Steuerdaten — in ein Verzeichnis außerhalb des Repos schreiben.

**Einreichungs-Register** („erledigt"-Seite): welche Erklärung/Zahlung ist wann eingereicht/bezahlt.
Einmal erfasst, zeigen die Steuertermine ✓ statt zu mahnen. Der Schlüssel ist immer `--entityId --kind --period`
(`--kind ustva|ust-jahr|euer|feststellung|gewst|est|dauerfrist|sonstige`).

| Befehl | Beschreibung |
|--------|--------------|
| `record_filing` | Einreichung/Zahlung erfassen oder ergänzen: `--filedAt`, `--paidAt`, `--declaredAmount` (Anmeldungssoll, treibt Z119), `--amount` (tatsächlich gezahlt), `--surcharge` (Säumniszuschlag), `--note`. |
| `list_filings` / `remove_filing` | Register auflisten (`--entityId`, `--year`) / Eintrag löschen. |
| `attach_filing_document` | Ein Dokument zuordnen — Bescheid, Schreiben des Finanzamts oder Nachweis: `--documentRef paperless:<id> --role bescheid\|mahnung\|uebertragungsprotokoll\|zahlungsbeleg\|schreiben\|sonstiges`. Verlangt einen vorhandenen Register-Eintrag. |
| `list_filing_documents` / `detach_filing_document` | Zuordnungen auflisten / entfernen. |
| `import_filing_protocols` | Übertragungsprotokolle aus Mein ELSTER (`--files <pdf>`, mehrfach; braucht `pdftotext`) ins Register übernehmen: Art, Periode, Eingangsdatum, Transferticket (Notiz) und — USt-VA Kz 83 / USt-Jahr Zeile 118 — das Anmeldungssoll; die Entität folgt der Steuernummer. Bei mehreren Protokollen derselben Erklärung gewinnt der späteste Eingang. `--dryRun` schreibt nichts. |
| `record_web_filing` | Eine in **Mein ELSTER** (Web-Formular) abgegebene Erklärung erfassen (USt-VA mit `--quarter` oder `--month`): frischer Snapshot, als `submitted` (`source=web-form`) markiert, mit **Transferticket** vom Übertragungsprotokoll + Register-Eintrag in einem Schritt. |

**Frei verfügbar** (`calculate_available_funds`) — was vom Kontostand einer Entität nicht schon dem Finanzamt oder Lieferanten
gehört: Kontostand − USt seit der letzten Voranmeldung (ab dem Tag nach der letzten im Register
eingereichten USt-VA) − fällige Steuerzahlungen (aus dem Register: überfällig, ohne Datum oder in den
nächsten **30 Tagen** fällig — ein App-Fenster, keine gesetzliche Frist) − offene Eingangsrechnungen −
bestätigte **laufende Kosten**, deren nächste Zahlung in denselben 30 Tagen erwartet wird (die Herleitung nennt
die Zahl ohne sie, die erste Fassung). Daneben die **Steuerrücklage** des Jahres (dieselbe Schätzung wie die Steuer-Prognose: ESt + GewSt −
geleistete Vorauszahlungen; negativ = Erstattung). Jeder Posten druckt seine Herleitung; fehlende Daten
heißen „nicht berechenbar, weil …". Felder: `--entityId`, `--year`, `--today YYYY-MM-DD`; in der App die beiden Karten auf der Übersicht.

**Hinweise** (`list_hints`) — die Hinweise eines Jahres: je Prüfung der Befund mit den betroffenen Buchungen/Rechnungen und
den Handlungen der App, „Geprüft, ohne Befund: …" oder „Nicht prüfbar, weil …". Dazu je Konto **Kontoauszug
lückenlos?** (Anfangssaldo + Umsätze = Endsaldo, fortlaufende Auszugsnummern, Monate ohne Umsätze).
`mark_hint_done` markiert den aktuellen Befund als in Ordnung (gespeichert mit Fingerabdruck — ein neuer
Befund erscheint wieder). Felder: `--entityId`, `--year`, `--today YYYY-MM-DD`, `--all`,
`--beforeFiling` (nur, was vor USt-VA und Jahreserklärung zu klären ist: **USt-Abweichung**, **Buchungen ohne
USt-Angabe**, **§ 13b nicht erkannt?**, **Anlagegut?** und die Warnungen der Geld-Prüfungen). Oberflächen-Tests:
`app/dev/hinweise-e2e.sh [shots-dir]`, `app/dev/vor-abgabe-e2e.sh [shots-dir]`.

**Zu prüfen** (`list_bookings_to_review`) — unklassifiziert oder nur von einer **Auffangregel**
erfasst (einer allgemeinen Regel, die nach dem Kategorie-Wort der Bank einordnet, nicht nach der
Gegenseite). Je Buchung Kategorie und die Regel, die gegriffen hat (`matchedRule` mit stabiler
`id`). `confirm_classification` merkt die aktuelle Kategorie als geprüft — die EÜR ändert sich nicht;
ändert sich die Kategorie später, ist die Buchung wieder zu prüfen. In der App: Tab „Zu prüfen" im
Buchungen-Hub mit „Regel aus Auswahl". Oberflächen-Test: `app/dev/zu-pruefen-e2e.sh [shots-dir]`.

**Erstattungen** (`list_refunds`) — Zahlungseingänge, die eine frühere Abbuchung erstatten könnten (Rückgabe,
Teilerstattung, Rückbuchung): je Eingang die Kandidaten — frühere Ausgaben an dieselbe Gegenseite binnen 365
Tagen, deren noch nicht erstatteter Betrag reicht; gleicher Betrag zuerst, dann gemeinsame Rechnungs- oder
Bestellnummer. `link_refund --transactionId <id> --originalTransactionId <kandidat>` verknüpft: die Erstattung erbt Kategorie und
USt-Satz und mindert Ausgabe und Vorsteuer im Jahr und Voranmeldungszeitraum des Eingangs (Quellen:
`docs/references/tax-sources.md`, „Erstattungen"). `reject_refund_candidate` blendet den Kandidaten dauerhaft aus,
`resolve_refund` nimmt die Verknüpfung zurück. In der App: „Gehört das zu dieser Zahlung?" im
Buchungsdetail und in „Zu prüfen". Oberflächen-Test: `app/dev/erstattungen-e2e.sh [shots-dir]`.

**Aufteilen** (`save_split`) — eine Buchung in Teile mit eigener Kategorie und eigenem USt-Satz aufteilen
(Splitbuchung): `--parts` nimmt die Teile als JSON, ein Teil ohne Betrag nimmt den Rest, die
Summe ist auf den Cent die Buchung; `--bewirtung` nimmt die Vorlage 70 % Bewirtungskosten / 30 % nicht abziehbar
(Vorsteuer voll). Ohne `--parts` und `--bewirtung` hebt es die Aufteilung auf und sagt, was danach gilt.
Liegt die Buchung in einem schon eingereichten Zeitraum, ändert sich nichts ohne `--despiteFiling` (dann ist eine
berichtigte Erklärung nötig). `list_splits` listet die aufgeteilten Buchungen. In der App: „Aufteilen"
im Buchungsdetail. Quellen: `docs/references/tax-sources.md`, „Splitbuchung". Oberflächen-Test:
`app/dev/splitbuchung-e2e.sh [shots-dir]`.

**Laufende Kosten** (`list_recurring_costs`) — Abbuchungen im festen Abstand (Miete, Software, Versicherung), erkannt über alle
Buchungen einer Entität: derselbe Empfänger (Name normalisiert), monatlich, viertel-, halbjährlich oder jährlich
± 5 Tage, der Betrag darf sich je Zahlung um bis zu 25 % ändern (Preisänderung mit Datum). Monatlich und
vierteljährlich ab drei Zahlungen, halb- und jährlich ab zwei; „beendet?" nach mehr als 1,5 Abständen ohne
Zahlung vor der neuesten Buchung. Nicht die wiederkehrenden Rechnungen (eigene Ausgangsrechnungen).
`decide_recurring_cost --key <key> --status confirmed|refused|ended|proposal [--interval …] [--amount …]`
speichert die Entscheidung an der Entität (`laufende_kosten`); nur bestätigte zählen in „Frei verfügbar“ und
fallen aus den Geld-Prüfungen. In der App: Tab „Laufende Kosten" im Buchungen-Hub.
Oberflächen-Test: `app/dev/laufende-kosten-e2e.sh [shots-dir]`.

**Verträge** (`list_contracts`, ADR 0004) im Ledger: Anbieter, Vertragsnummer, Konto, Kategorie, Betrag + Zyklus +
Toleranz, Beginn, Erstlaufzeit, Verlängerung (leer = unbefristet), Kündigungsfrist, Zahlart samt Gläubiger-ID
und Mandatsreferenz, Status. `list_contracts` nennt Monatsbetrag und nächste Kündigungsfrist (berechnet, nie
gespeichert), `get_contract` einen Vertrag mit allem; `save_contract [--id …] --entityId … --name … [--amount …]
[--cycle …] …` legt an oder ändert (`null` in `--input` leert ein Feld), `archive_contract` archiviert.
`match_contract` zeigt passende Abbuchungen (über Gläubiger-ID, Mandatsreferenz, IBAN, Name oder Suchtext) und
Befunde: fehlende, zurückgebuchte (Rücklastschrift binnen 60 Tagen) und geänderte Zahlungen, gemessen an der
neuesten Buchung; `decide_contract_transaction` und `link_contract_document` ordnen Buchung und Dokument zu.
`list_contract_deadlines [--days 90] [--reminders 3m,2m,14d]` nennt die Kündigungsfristen, mit `--ics` als
Kalender (gestaffelte Alarme 3 Monate, 2 Monate und 14 Tage vorher, frei wählbar).
`suggest_contract_from_document` liest Laufzeit, Kündigungsfrist, Preis und Vertragspartner aus einem Dokument
(`paperless:42` oder eine eingebaute Id) und **gibt sie nur aus** — je Feld mit Sicherheit, Textstelle und dem
bisher eingetragenen Wert; geschrieben wird nichts, dafür ist `save_contract` da. Braucht den eingeschalteten
Assistenten und eine eingerichtete KI; gratis gehostete Modelle sind gesperrt, bevor der Text das Gerät verlässt.
Oberfläche: die Ansicht **Verträge** in der nativen App (Liste, Detail, Formular, `.ics`-Export) —
[docs/app/README.md](../docs/app/README.md#14-verträge--laufzeit-kündigungsfristen-abbuchungen).

### zve — zu versteuerndes Einkommen je Veranlagungsjahr

Das **zvE** (§2 Abs. 5 EStG) eines Jahres als abfragbarer Wert **mit Herkunft**. Einkommensabhängige
Programme (Baufinanzierung, Förderungen mit Einkommensgrenze) verlangen genau diese Zahl; sie steht
sonst nur im Bescheid-PDF und wird von Hand abgelesen — genau so wurde in einem realen Vorgang
monatelang gegen die falsche Schwelle geprüft.

Jede Antwort nennt ihre `herkunft`:

- **`bescheid`** — aus dem Einkommensteuerbescheid übernommen und mit Belegverweis (`paperless:<id>`)
  + Erfassungsdatum hinterlegt. Verbindlich.
- **`schaetzung`** — aus der eigenen ESt-Berechnung abgeleitet (`est_report`). **Kein Bescheidwert**
  und wird nur geliefert, wenn ausdrücklich `--includeEstimate` gesetzt ist — so kann niemand versehentlich
  eine Schätzung als Bescheidwert weiterreichen.

**Bewusst schmal:** geliefert wird nur der Wert *eines* Jahres mit seiner Herkunft. Mittelung über
mehrere Jahre, Familien-Zuschläge und Förder-Stufenlogik sind Förderrecht und gehören ins
konsumierende Projekt, nicht hierher. Die Logik liegt komplett in `core/actions/zve.ts`, damit CLI,
MCP und später ein D-Bus-Dienst denselben Wert liefern.

| Befehl | Beschreibung |
|--------|--------------|
| `read_zve` | Alle erfassten Jahre auflisten, mit `--year` den Wert eines Jahres (`--includeEstimate` für den ausdrücklichen Rückfall auf die eigene Schätzung). |
| `record_zve` | Wert aus dem Bescheid erfassen/ersetzen: `--jahr --betrag` plus `--belegId paperless:<id>` (dringend empfohlen — ohne Beleg ist der Wert nicht nachprüfbar und wird als solcher markiert) und `--notiz`. Ein Änderungsbescheid ersetzt den Jahreswert. |
| `suggest_zve` | Betrag + Veranlagungsjahr aus dem OCR-Text eines Bescheids **vorschlagen** (`--belegId paperless:<id>`), mit den Fundstellen im Klartext zum Gegenlesen. Geschrieben wird nichts, dafür ist `record_zve` da. |
| `remove_zve` | Erfassten Wert eines Jahres löschen (`--jahr`). |

### Kontakte

Einzelner Zugriff auf den Kontaktstamm, etwa für einen neuen Ansprechpartner bei einem Kunden. Der Massenpfad
(Qonto-Kunden und Paperless-Korrespondenten abgleichen) ist `import_contacts` oder „Importieren" in der App.

| Befehl | Beschreibung |
|--------|--------------|
| `save_contact` | Anlegen (`--entityId` und `--name` oder `--firstName`/`--lastName`), mit `--id` ändern; nicht genannte Felder bleiben. Ohne `--id` entsteht immer ein NEUER Eintrag, also vorher `list_contacts` prüfen. |
| `list_contacts` | Kontakte einer Entität auflisten. |
| `remove_contact` | Kontakt löschen (`--entityId --id`). |

### Projekte und Zeiten

Kundenprojekte je Entität (inline `projects` in `steuererklaerung.json`): Kunde (Kontakt), Domains und
optional die Kontaktperson fürs Anschreiben (`--greeting`, `--first-name`, `--formality du|sie|inherit`). Ein
Projekt kann mehrere wiederkehrende Posten haben (`set_schedule_project`), ein Posten gehört
zu höchstens einem Projekt desselben Kunden. Die Anrede im Anschreiben: Kontaktperson des Projekts →
`customer.greeting`/`customer.formality` des Postens → leer mit Hinweis. Projekte sind freiwillig.

| Befehl | Beschreibung |
|--------|--------------|
| `list_projects` / `get_project` | Alle Projekte einer Entität / ein Projekt (`--id`). |
| `add_project` | Anlegen: `--entityId firma --input '{"input":{"name":"…","contactId":"c_…","domains":["beispiel.de"]}}'`. |
| `update_project` | Ändern: `--id`, `--patch '{…}'`; nicht genannte Felder bleiben, `null` leert eins. `"contactPerson":{"formality":null}` setzt die Anredeform auf „wie im Vertrag“ zurück. |
| `remove_project` | Löschen — verweigert, solange ein Posten am Projekt hängt. |
| `suggest_projects` | Schlägt Projekte aus Kunde + Domains der Posten vor; schreibt nichts. |
| `show_project_result` | Projektergebnis (Umsatz − Kosten) je Projekt mit Rechnungen, zugeordneten Ausgaben und Herkunft („manuell", „via Regel …"), Stunden und Ergebnis je Stunde. |
| `assign_project` | Ausgaben einem Projekt zuordnen: `--entityId --year --transactionIds` (mehrfach), `--projectId`; `null` heißt „Kein Projekt" und gewinnt gegen eine Regel. `--partNumber <n>` nur ein Teil einer aufgeteilten Buchung, `--rule '{"pattern":"…"}'` merkt das Muster zusätzlich als Projektregel. |
| `unassign_project` | Die Zuordnung (oder „kein Projekt") zurücknehmen. |
| `list_project_rules` / `remember_project_rule` / `remove_project_rule` | Die Projektregeln lesen, anlegen, entfernen. Eine Regel ändert nichts an Zuordnungen von Hand. |
| `start_tracking` / `stop_tracking` / `current_time_tracking` | Den Timer starten, stoppen, ansehen. `--project` nimmt eine Projekt-Id, einen Namen oder ein freies Label. |
| `add_time_entry` / `update_time_entry` / `remove_time_entry` | Zeiten nachtragen, ändern, löschen, z. B. `--startedAt "2026-08-12 14:00"`. Ein Eintrag auf einer Rechnung oder einem Entwurf bleibt, wie er ist. |
| `list_time_entries` / `time_report` | Einträge auflisten / je Projekt summieren. |
| `create_invoice_from_time` | Rechnungsentwurf aus den offenen Zeiten eines Kunden: `--contactId --hourlyRate 85 --vatRate 0.19`. |
| `import_time_csv` | Den Export des alten Trackers einlesen (`--file`, `--dryRun`); ein zweiter Lauf legt nichts doppelt an. |

**Projekte auch für Ausgaben (Idee 14).** Eine Ausgabe gehört zu einem Projekt durch eine Entscheidung an der
Buchung (Ledger, `booking_projects`, im Entscheidungs-Log als `projekt.*`) oder durch eine Projektregel
(`elster.klassifizierung.projekt_regeln`: Muster → Projekt, `ausnahmen`, gleiche Form und gleiches Matching wie
die Buchungsregeln); die Entscheidung gewinnt. Das **Projektergebnis** ist eine interne Auswertung, keine
Steuerzahl: Umsatz = Netto der ausgestellten Rechnungen, auf denen die Stunden des Projekts abgerechnet sind
(mehrere Projekte auf einer Rechnung: nach Stunden geteilt), Kosten = Netto der zugeordneten Ausgaben, wie die EÜR
sie bucht (private und neutrale Teile einer aufgeteilten Buchung, Einnahmen und Erstattungen zählen nicht),
Ergebnis = Umsatz − Kosten, dazu Stunden und Ergebnis je Stunde. Eine aufgeteilte Buchung lässt sich je Teil
zuordnen (`--partNumber`); ein Teil ohne eigene Zuordnung folgt der Buchung. MCP: `show_project_result` (read-only,
mit Regel-Vorschau), `assign_project` (schreibend). In der App: „Auswählen" → „Projekt zuordnen" in Buchungen,
„Projekt" im Buchungsdetail, Ergebnis, Kosten und Regeln im Projekt (Ansicht Projekte). Oberflächen-Test:
`app/dev/projekte-e2e.sh [shots-dir]`.

Bei Zeiten trägt der Eintrag bei einem eindeutigen Treffer die Projekt-Id und den Kunden des Projekts, sonst bleibt der freie Name wie bisher.

### web

**Review-UI** (Hono auf GJS + Adwaita-Web-Components, an `127.0.0.1` gebunden):
Transaktionen + Belege, Steuer-Übersicht (EÜR · USt · GewSt · Feststellung), **Auswertungen
(monatliche BWA)** und geleistete Steuerzahlungen — gespiegelt aus denselben Actions wie
CLI/MCP. Multi-Entity über `steuererklaerung.json`: `gjsify run start web`, dann die Adresse öffnen,
die das Terminal ausgibt. Sie enthält ein Token, das nur bis zum nächsten Start gilt; ohne das Token
antwortet der Server nicht. Ein Dienst setzt es selbst mit `STEUER_WEB_TOKEN` (mindestens 24 Zeichen),
ein Skript schickt es als `Authorization: Bearer …`. Wer mit `vite` entwickelt, startet beide mit
demselben `STEUER_WEB_TOKEN`. Alles, was die Oberfläche ändert, läuft wie überall durch die
Befehlsschicht und steht im Journal (`steuer list_command_journal`, Herkunft `web`).

**Native GNOME-App (parallel zur Web-UI):** dieselbe Informationsarchitektur, aber mit nativen
GTK-4/libadwaita-Widgets statt Adwaita-Web-Components — der erste Schritt zur vollständig nativen
GJS/Adwaita-Portierung. `gjsify run build:app && gjsify run start:app` (braucht eine Desktop-Session;
gjsify bringt die Toolchain mit, kein Node nötig). Beide Front-Ends teilen sich ein Backend; Details
+ Roadmap in [`src/frontends/desktop/README.md`](src/frontends/desktop/README.md).

Der Tab **Konten** (`src/core/actions/accounts.ts` + `account-routes.ts`) verwaltet die
Kontoanbindungen: er listet jedes Konto im Store (Qonto · FinTS · CAMT-Datei · PayPal) mit
Entität, Buchungszahl, Zeitraum, Saldo; **importiert Exporte** (CAMT-XML, PayPal/Amazon-CSV,
Qonto-XLS → Store + Ledger); **trennt** Konten (alles löschen = NDJSON + Cursor + Ledger-Zeilen,
oder nur den Sync-Cursor stoppen); und legt **Live-Anbindungen** an (Qonto-Key bzw.
FinTS-Zugang → `.env` + den `fints`-Abschnitt von `steuererklaerung.json`) samt **„Jetzt synchronisieren"**. List/Import/Trennen
sind reines Dateisystem/SQLite → sicher im Handler; der Live-Sync (Netz) und der
Cache-Neuaufbau danach laufen im `setTimeout(0)`-Job (außerhalb des Handlers → deadlock-sicher),
den der Client pollt. Schreib-Tools/Credentials bleiben localhost-only; `.env` wird nie
committet. (Fragt die Bank nach einer TAN, fragt das Terminal, in dem `steuer web` läuft. FinTS-Erstanmeldung inkl. TAN weiterhin im Terminal: `request_bank_fetch --operation sync`.)

Die **BWA** (`/api/bwa`, `src/core/elster/bwa.ts`) ist eine monatliche betriebswirtschaftliche
Auswertung aus den klassifizierten Buchungen (Umsatz → Wareneinsatz → Rohertrag →
Betriebskosten → Betriebsergebnis je Monat + Σ Jahr). Neutrale Posten zählen nicht ins
Ergebnis; das Jahres-Betriebsergebnis entspricht exakt dem EÜR-Gewinn. Für Privat-Entitäten
ausgeblendet.

**Verständlichkeit:** ein **🎓 Lernmodus** im Header (umschaltbar, in localStorage) blendet je
Ansicht eine Erklärzeile ein; unabhängig davon öffnen kleine **„?"-Symbole** (`<bh-help>`,
Glossar in `src/frontends/web/client/lib/glossary.ts`) Klartext-Popovers zu Fachbegriffen (EÜR,
USt-Zahllast, §24, Rohertrag, Messbetrag, Kleinunternehmer …) — clean by default, Hilfe auf Abruf.

Der Tab **Einstellungen** (`/api/settings`) steuert zwei unabhängige Dinge
([docs/app/ki-und-mcp.md](../docs/app/ki-und-mcp.md)): (1) den **eingebauten KI-Assistenten** an/aus,
eine persönliche Einstellung in der `settings.json` des Benutzers (aus ⇒ Tab ausgeblendet,
`/api/chat` gesperrt), und (2), in `steuererklaerung.json`, welche **MCP-Tool-Gruppen nach außen offen** sind — der
MCP-Server (`steuer mcp`, stdio oder HTTP) exponiert nur die aktivierten Gruppen
(Paperless · Qonto · Transactions · Reconciliation · Dokument-Workflow · Cross-System
· ELSTER · Rechnungen · Kontakte), und die **mutierenden** Tools nur, wenn `mcp.allowWrite` gesetzt ist
(Default: read-only). So kann ein externer Assistent (ChatGPT, Claude Code …) gezielt
angebunden werden. Die Qonto-Gruppe enthält z. B. das schreibende Tool
`create_outgoing_invoice_draft` (provider-agnostischer Rechnungs**entwurf** über das Entitäts-
Back-end, niemals Versand) — nur sichtbar, wenn `allowWrite` gesetzt ist. MCP-Änderungen wirken
beim nächsten Start des MCP-Servers.

Der **Assistent** (`/api/chat`, `src/core/actions/assistant/chat.ts` + `chat-agent.ts`) beantwortet Fragen zu
den Zahlen der aktiven Firma. Mit dem Claude Agent SDK arbeitet er **agentisch**: er bekommt
einen kleinen Satz **read-only Werkzeuge** über den In-Memory-Jahres-Cache (`overview`,
`list_transactions`, `get_transaction`, `bwa_by_month`, `list_hinweise`) und sucht sich die
nötigen Daten selbst zusammen — z. B. „Was sind meine größten Ausgaben?" ruft
`list_transactions` auf und nennt konkrete Buchungen. Dazu kommen **Live-Tools**, die — wenn
Paperless eingerichtet ist, nie in der Demo, unabhängig vom MCP-Schalter — direkt die echten Systeme abfragen:
`paperless_search`/`paperless_get` (Belege live in Paperless, nur Metadaten, kein OCR-Body).
Diese Live-Reads laufen **in-process** im selben `setTimeout(…,0)`-Job (also außerhalb des
Request-Handlers → der libsoup-Fetch ist deadlock-sicher; verifiziert auf GJS); Schreib-Tools
bekommt der Auto-Assistent nie. Weitere Gruppen (Qonto, Cross-System, …) lassen sich nach demselben
Muster ergänzen. Die Werkzeuge sind eine Allow-Liste
(kein Bash/Read/Write, kein Schreibzugriff) und lesen nur den Cache (kein Live-Fetch → kein
libsoup-Deadlock); sie laufen im selben `setTimeout(…,0)`-Job wie der einfache Pfad. Mit
einem anderen Provider (oder bei einem Fehler im agentischen Pfad) fällt er auf die
einfache, aggregierte Single-Shot-Antwort zurück. An die KI gehen nur die Zahlen hinter den
Ansichten (inkl. einzelner Buchungen: Gegenpartei + Beträge), **keine** IBANs, Steuernummern,
Zugangsdaten oder Belegtexte. Der LLM-Aufruf (Standard: Claude Agent SDK, `LLM_PROVIDER`) läuft als
**asynchroner Job auf einem frischen Main-Loop-Tick** (`setTimeout(…,0)`, nie im
Request-Handler verschachtelt) → er umgeht den libsoup-in-Handler-Deadlock; der Client
pollt das Ergebnis. Als Kontext werden nur die **aggregierten Kennzahlen** (EÜR/USt/BWA/
Fristen/Hinweise) gesendet — keine IBANs/Steuernummern. Keine Steuerberatung.

Der Tab **Einblicke** (`/api/hinweise`, `src/core/elster/hinweise.ts`) sammelt kontextuelle,
aus den Daten berechnete Hinweise — z. B. den **§19-Kleinunternehmer-Check** (Umsatz vs.
25.000 € / 100.000 €), „USt-Vorauszahlungen noch nicht erfasst", Vorsteuer ohne Beleg,
unklassifizierte Buchungen, Betriebsaufgabe/§24, neutralisierte Doppelzahlungen — nach
Dringlichkeit sortiert (Warnung › Tipp › Info). Keine Steuerberatung; für Geschäfts­entitäten.

Der **Steuer-Tab** trägt oben ein **Dashboard** (`/api/dashboard`, `src/core/elster/fristen.ts`):
die Abgabefristen der Jahreserklärungen (Regelfrist 31.07. des Folgejahres ohne Berater, plus
`deadline_extension_months` aus der Config) mit „in N Tagen", die geschätzte eigene Steuerlast
(USt-Abschlusszahlung + Gewerbesteuer) und der Status je Erklärung. Die ESt ist Sache der
Gesellschafter (abhängig von deren übrigen Einkünften) und wird bewusst **nicht** geschätzt —
nur die festgestellten Einkünfte werden ausgewiesen.

**Mehrere Entitäten (Firmen).** Das gitignorierte **`steuererklaerung.json`** (v1-Manifest, Vorlage:
`steuererklaerung.example.json`) listet unter `entities[]` alle Firmen und ordnet ihnen die Store-Konten
zu — z. B. eine GbR (`camt:*`), ein Einzelunternehmen (`qonto:…*`) und Privat (`fints:…:*`). Die
Web-UI bekommt im Header einen **Firmen-Umschalter**; alle Ansichten filtern auf die Konten der
aktiven Firma. Eine Entität **ohne** `elster`-Abschnitt (z. B. „Privat") zeigt nur Transaktionen +
Zahlungen, keinen Steuer-Tab. Ist keine Firma gewählt, nutzt die UI die erste Geschäfts-Entität.

| Subcommand | Description |
|------------|-------------|
| `web` | Startet die Review-UI. Optionen: `--port` (Default 3000), `--host` (Default 127.0.0.1), `--years` (kommasepariert, Default: Config-Jahr). Multi-Entity über `steuererklaerung.json`. Daten werden **beim Start** je (Entität × Jahr) vorgeladen (der GJS-Server darf zur Laufzeit nicht selbst nach außen fetchen). |

### reconcile

Verknüpft Paperless-Rechnungen mit Buchungen aus dem **lokalen** Transaktions-Store
(`camt:`/`fints:`/`qonto:`) — für **geschlossene Konten**, die nicht mehr über die Qonto-API
erreichbar sind (z. B. ein aufgelöstes Unternehmen). Schreibt dieselben `qonto_*`-Felder
(`qonto_settled_at`, `qonto_transaction_amount`, …) wie der Live-Qonto-Abgleich, sodass die
USt-VA-/EÜR-Aggregation unverändert funktioniert. Auto-Match über Betrag (±Toleranz), Richtung
(Soll/Haben) und Datumsnähe (Rechnungs-/Fälligkeitsdatum), nur **eindeutige** Treffer werden
geschrieben.

| Subcommand | Description |
|------------|-------------|
| `reconcile_store_batch` | Batch: verknüpft alle noch unverknüpften Rechnungen eines Zeitraums mit ihrer Store-Buchung (nur eindeutige Treffer). Optionen: `--year` (Pflicht), `--month`, `--accountKey`, `--maxDayGap` (def. 60), `--amountTolerance` (def. 0.01), `--limit`, `--force`, `--dryRun`. |
| `match_document_to_store_transaction` | Ein Dokument abgleichen (`--documentId`): Auto-Match oder explizit `--storeTransactionId`. |
| `get_store_reconciliation_status` | **Lückenreport** für einen Zeitraum: verknüpfte/unverknüpfte Store-Buchungen und Rechnungen, plus Buchungen, die belegfrei sein dürfen (Übertrag, Gebühren, Privatentnahme). Optionen: `--year` (Pflicht), `--month`, `--accountKey`. |
| `suggest_link_candidates` | Mögliche Belege zu einer Buchung (`--transactionId`) oder Buchungen zu einem Beleg (`--documentId`). |

#### Steuer-Workflow für ein geschlossenes Konto (z. B. EÜR 2025)

1. **CAMT importieren** (einmalig): `import_account_file --format camt --path <pfad>` → Verlauf landet als `camt:<iban>` im Store.
2. **KI-Felder + Kategorie** über alle Jahres-Belege (überschreibend): `extract_incoming_invoice_fields --force --from 2025-01-01 --to 2025-12-31` (und `extract_outgoing_invoice_fields`). Füllt Beträge, Datum **und** `accounting_category`.
3. **Beleg ↔ Zahlung verknüpfen**: `reconcile_store_batch --year 2025 --dryRun` prüfen, dann ohne `--dryRun`. Setzt das Zahldatum (`qonto_settled_at`) aus dem Store.
4. **Lücken schließen**: `get_store_reconciliation_status --year 2025` → fehlende Belege/Zahlungen klären.
5. **EÜR-Zahlen**: `euer_report --year 2025` → Summen, Gewinn, USt-Zahllast und Kennzahlen-Blatt zum Eintragen in Mein ELSTER (Anlage EÜR + USt-Jahreserklärung). Die **Feststellungserklärung** (GbR) bleibt manuell/StB.

### ledger

**SQLite-Hauptbuch** als Fundament der künftigen Buchhaltungssoftware (System-of-Record). Hält
**RAW-Buchungen** (unveränderliche Fakten, idempotenter Upsert) plus Stammdaten (Entitäts-Slots:
CAMT-Import/Geschäftskonto/privat, Konten, **Kontenrahmen** aus `SKR03_TO_EUER`). Die **Entscheidungs-Schicht**
(`classifications`/`periods`/`audit_log`) ist als Gerüst angelegt, bleibt aber **leer/offen** — pro
Buchung wird (noch) nichts persistiert/festgeschrieben, bis die Buchhaltung geprüft ist.

DB-Datei: `transactions-data/ledger.db` (gitignored; überschreibbar via `LEDGER_DB_PATH`).
Speicher ist das eingebaute **`node:sqlite`** (`DatabaseSync`) — unter GJS liefert gjsify
(`@gjsify/sqlite` über `@gjsify/sqlite-native` und die System-`libsqlite3`) dasselbe Modul, derselbe Code läuft also auf **GJS und Node**
ohne Abstraktion. (Hinweis: Schema-DDL wird statementweise ausgeführt, nicht als ein
Multi-Statement-String — gjsifys `exec()`-Splitter verträgt eingebettete SQL-Kommentare nicht.)

| Subcommand | Description |
|------------|-------------|
| `ledger_init` | Schema anlegen + Stammdaten seeden (3 Entitäten + Kontenrahmen). Idempotent. |
| `ledger_import` | Jede RAW-Buchung aus dem NDJSON-Store ins Hauptbuch übernehmen (idempotenter Upsert). Schreibt **keine** Klassifizierungen. |
| `ledger_status` | Inhalt anzeigen: Schema-Version, Stammdaten- + Buchungszahlen je Konto/Entität. |

### Kommando-Journal

Die Spur aller Schreibvorgänge, die die App verarbeitet hat (ADR 0006,
Punkt 5). Jeder Schreibvorgang läuft als *Kommando*: ein UUIDv7 als Id, die Eingabe gegen das
Schema der Aktion geprüft, die Aktion ausgeführt, eine Zeile im Journal — `accepted` mit der
Antwort oder `rejected` mit dem Grund.

Die Liste zeigt **Reihenfolge (seq), Zeit, Herkunft, Aktion und Status** — **nie die Argumente**.
Die Eingaben tragen Steuernummern, Beträge und Belegverweise; eine Liste, die personenbezogene
Daten ins Terminal schreibt, landet im Screenshot. `get_command_journal_entry --id <id>` holt **einen** Eintrag mit
seinen Argumenten — das ist der bewusste Weg dorthin.

`list_command_journal [--limit <n>]` nennt die letzten Kommandos, älteste zuerst (Standard 100).

Die Herkunft (`origin`) sagt, wer geschrieben hat: `mcp` (ein externer Agent am MCP-Server),
`assistant` (der eingebaute Assistent), `cli`, `desktop`, `web`. Ohne Ledger gibt es keine Zeilen.

### serve

**Ohne Fenster laufen** — auf einem Server oder NAS, damit sich gekoppelte Geräte verbinden können
(ADR 0006). Der Prozess läuft bis zu einem Signal (`SIGTERM`), passt also in eine systemd-Unit.

Die Bücher führt genau ein **Hauptgerät**. Alle anderen halten eine Kopie: ein **Client** zum
Arbeiten, ein **Server**, der immer läuft, ältere Stände sichert und die Bücher weitergibt. Ohne
Beitritt ist jede Instanz ihr eigenes Hauptgerät.

**Ändern auf einer Kopie:** Die Änderung führt das Hauptgerät aus, direkt oder über den Server; dafür
muss eine Verbindung bestehen. **Kontakte, Zeiten und eigene Rechnungsentwürfe** gehen auch ohne: Sie
erscheinen sofort und gehen raus, sobald das Hauptgerät erreichbar ist. Hat sich dort inzwischen
dasselbe geändert, bleibt die Änderung als Konflikt stehen, bis du sie verwirfst. Unterschreiben, an
ELSTER senden, Jahre sperren, Bankabruf und KI-Läufe gehen nur am Hauptgerät.

**In der App:** *Einstellungen → Geräte* koppelt, sperrt, übernimmt die Bücher und zeigt, was wartet
oder abgelehnt wurde. Den Dienst startet die App selbst, sobald ein Gerät gekoppelt ist, und beendet
ihn beim Schließen. Läuft `serve` schon für dieselben Daten, nutzt sie diesen. Offene Ansichten laden
neu, wenn ein anderes Gerät etwas ändert.

| Command | Description |
|---------|-------------|
| `serve` | Instanz ohne Fenster starten. Optionen: `--port <n>` (Default 47620), `--host <adresse>` (Default alle Schnittstellen). |
| `serve --pair` | Zusätzlich einen Kopplungscode zeigen (QR und Text; fünf Minuten, ein Gerät). Läuft der Dienst oder die App schon, zeigt der Befehl nur deren Code. |
| `pair_device` | Auf dem anderen Gerät: fragt nach dem Code. Ohne Terminal: `--stdin pairingSecret`. |
| `list_devices` | Gekoppelte Geräte, mit Verbindung, App-Version und letztem Kontakt. |
| `update_device --device <name>` | `--name`, `--addAddress host:port` (VPN, Portweiterleitung), `--removeAddress`. |
| `revoke_device --device <name>` | Gerät sperren. Es behält, was es schon hat. |
| `join_device --device <name>` | Die Bücher dieses Geräts übernehmen, `--role client` (Default) oder `server`. Sichert zuerst, was hier liegt, und ersetzt es dann. |
| `get_sync_status` | Rolle, Hauptgerät, Stand und der letzte Fehler. |
| `list_pending_changes` | Änderungen von hier, die das Hauptgerät noch nicht hat oder abgelehnt hat, mit Grund. |
| `discard_pending_change --id <id>` | Eine solche Änderung verwerfen, samt denen, die darauf aufbauen. |
| `become_main_device` | Dieses Gerät zum Hauptgerät machen. Tritt das bisherige danach bei, kommt nach, was es seit seinem letzten Stand neu angelegt hat; der Rest steht dort unter `list_pending_changes`. |

Im lokalen Netz finden sich die Geräte selbst (UDP 47616). `STEUER_DEVICE_NAME` setzt den
angezeigten Namen, `STEUER_DEVICE_KEY_FILE` den Pfad der Schlüsseldatei. Je Datenverzeichnis läuft ein
Knoten: Solange der Dienst läuft, startet kein zweiter.

### transactions

Unified transaction store across **Qonto + FinTS (Volksbank et al.)**. `sync_transactions` pulls new transactions incrementally into a
local NDJSON store; `search_transactions` and `summarize_transactions` then query **all accounts at
once**. `camt_export_*` and `qonto_export_*` read an export file without importing it.
The store keeps history beyond a bank's live window (FinTS serves only ~90 days), so regular
syncs never re-fetch everything. Store dir: `transactions-data/` (gitignored; override with
`TRANSACTIONS_DATA_DIR`). Account keys: `qonto:<bankAccountId>`, `fints:<configName>:<accountNumber>`.

| Subcommand | Description |
|------------|-------------|
| `sync_transactions` | Fetch new transactions from all sources (incremental). Options: `--account <qonto\|fints-config-name>`, `--from YYYY-MM-DD`, `--full`. **Qonto runs unattended; FinTS triggers a SecureGo/TAN approval** (run it in a terminal). |
| `search_transactions` | Search across all accounts (newest first): `--query`, `--from`, `--to`, `--minAmount`, `--maxAmount`, `--side income\|expense`, `--source qonto\|fints\|camt`, `--accountKey`, `--limit`. |
| `summarize_transactions` | Per-account counts, date ranges, totals (in/out/net). |
| `import_account_file --format camt --path <path>` | Import CAMT.052/053 XML exports (file, account folder, or a parent folder with per-account subfolders) into the store and the ledger. **Matched IBAN** → backfills an existing account's history beyond the FinTS ~90-day window (by default only transactions older than the account already has; `--full` imports everything). **Unmatched IBAN** → imports a standalone/closed account (e.g. a dissolved company's Qonto, no longer API-reachable) under its own `camt:<iban>` key with full history (idempotent). Several distinct accounts in one flat folder: import each file individually. The other formats are `paypal`, `qonto-xls` and `amazon`. |
| `list_import_batches`, `undo_import_batch --batchId <id>` | Show the imports, and take one back. |
| `request_bank_fetch --operation balance\|transactions\|sync` | Ask the bank directly (FinTS). In a terminal the call is made at once and asks for PIN and TAN; the assistant's request waits for you in the app. |

**FinTS statements:** `plan_fints_statements` shows which PDF account statements the DMS lacks, `apply_fints_statements` uploads them (both trigger a TAN) — see [docs/app/fints-kontoauszuege.md](../docs/app/fints-kontoauszuege.md).

Amounts are **signed EUR** (expense negative). Prerequisites: Qonto creds (see Credentials) for the
Qonto source; a synced FinTS account (`request_bank_fetch --operation sync`) for the FinTS source.

**Regelmäßig syncen (Cron):** Qonto unbeaufsichtigt z. B. stündlich; FinTS braucht die TAN-Freigabe,
also nur dort, wo du sie bestätigen kannst (oder seltener, manuell):

```cron
# Qonto: stündlich, unbeaufsichtigt
0 * * * * cd /pfad/zu/steuererklaerung/app && gjsify run start sync_transactions --account qonto >> transactions-sync.log 2>&1
```

FinTS: `gjsify run start sync_transactions --account musterbank-privat` interaktiv ausführen
(SecureGo-Push in der App bestätigen). Der Store wächst inkrementell; ältere Daten bleiben erhalten.

**MCP:** Die Tools `search_transactions` und `summarize_transactions` durchsuchen denselben Store
read-only (keine Bank-Calls, keine TAN) — so kann der Agent alle Konten in *einem* Aufruf prüfen.

**Logging:** The CLI can append log lines to files for debugging. Use `getLogger(name?)` from `src/core/lib/logger.ts`: with a name (e.g. `getLogger('sync-import')`) it writes to `<name>.log` in the current directory; without a name, to `app.log`. Override path: `LOG_FILE` for the default logger, or `LOG_FILE_<NAME>` for a named one (e.g. `LOG_FILE_SYNC_IMPORT` for sync-import.log).

### Mail, contacts and calendar → Curlew

GNOME Online Accounts, contacts, calendar and mail (IMAP) are no longer part of this project.
They moved to **[Curlew](https://github.com/JumpLink/curlew)**, which does the same job
properly: structured search, folders, real attachment downloads and a local full-text index.
It registers as its own MCP server alongside this one, so an assistant can search mail there
and file the result here — `mail_save_attachment` then `upload_paperless_document`.

## Credentials

- **Qonto:** Set `QONTO_ENV=production` or `QONTO_ENV=staging`. You can keep both credential sets in `.env`: use `QONTO_PRODUCTION_SIGN_IN` / `QONTO_PRODUCTION_SECRET_KEY` for production and `QONTO_STAGING_SIGN_IN` / `QONTO_STAGING_SECRET_KEY` / `QONTO_STAGING_TOKEN` for staging. Unprefixed `QONTO_SIGN_IN` / `QONTO_SECRET_KEY` act as fallback. Optional per-env default bank account: `QONTO_PRODUCTION_DEFAULT_BANK_ACCOUNT_ID`, `QONTO_STAGING_DEFAULT_BANK_ACCOUNT_ID` (or `QONTO_DEFAULT_BANK_ACCOUNT_ID`). Optional: `QONTO_BASE_URL` to override the env-specific API URL.
- **Paperless-NGX:** Base URL + API token from "My Profile" in the UI.
- **LLM engine (Paperless review/classify/extract):** selected via `LLM_PROVIDER` (`claude` default, `scaleway` fallback) and `LLM_MODEL`. The `claude` provider uses the Claude Agent SDK on your logged-in subscription — **no API key needed** (set `ANTHROPIC_API_KEY` only to bill per token, e.g. in CI). Pick the model with `LLM_MODEL` (e.g. `claude-opus-4-8` for Opus, `claude-sonnet-4-6` for cheaper/faster). The `scaleway` provider still works for batch/cheap runs (`SCALEWAY_API_KEY`, `SCALEWAY_PROJECT_ID`/`SCALEWAY_BASE_URL`, optional `SCALEWAY_CHAT_MODEL`). The `opencode` provider runs each job through lotsman's `runJob` with the assistant pane's agent, login and model policy (free hosted models refused, no tool permissions); `LLM_MODEL` takes a `provider/model` id, unset uses the agent's current model. Every provider holds the answer to the job's Zod schema; a failure shows a fixed message and never logs the answer.

## Qonto client (programmatic)

The Qonto client (`src/core/clients/qonto/`) exposes:

- **Organization:** `getOrganization()`, `check()`
- **Bank accounts:** `listBankAccounts()`, `getBankAccount()`
- **Transactions:** `listTransactions()`, `getTransaction()`
- **Attachments:** `getAttachment()`, `uploadAttachment()`, `listTransactionAttachments()`, `uploadAttachmentToTransaction()`, `removeAttachmentFromTransaction()`
- **Statements:** `listStatements()`, `getStatement()`

Auth and env: controlled by `QONTO_ENV`; credentials from `QONTO_PRODUCTION_*` / `QONTO_STAGING_*` (or fallback `QONTO_SIGN_IN`, `QONTO_SECRET_KEY`). Optional: `QONTO_BASE_URL`. Exports: `getQontoEnv()`, `getDefaultBankAccountId()`.

## API docs

- [Qonto](https://docs.qonto.com/introduction/welcome) · [Paperless-NGX](https://docs.paperless-ngx.com/api/)
