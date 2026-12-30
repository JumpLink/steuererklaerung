# AI document enrichment — one prompt source and a recorded rationale

Moved out of AGENTS.md. The rule that stays there: prompt text lives only in `src/core/lib/prompts.ts` and, for German books, `src/core/countries/de/receipt-fields.ts`; every AI metadata decision records its rationale in `ai_note`.

The Paperless AI-enrichment workflow is unified: it is driven from **one** prompt
source and every AI metadata decision records **why** it was made.

- **Prompt source of truth = `src/core/lib/prompts.ts`** (what is read out of a receipt for German books, with the
  lists of allowed answers: `src/core/countries/de/receipt-fields.ts`)**.** All enrichment prompt text
  (invoice extraction, classification, metadata-review system rules, and the MCP
  prompt text) lives here — never duplicate prompt strings into a frontend.
- **`ai_note` (KI-Hinweis) convention.** Every AI-made metadata decision records a
  short rationale into the Paperless custom field `ai_note`: **what** the review
  changed/resolved + **provenance** (model), as ONE concise German line (< 200
  chars), overwriting any prior note (fresh each review). The
  `review_document_metadata` action writes it automatically (deterministic
  post-step in `src/core/actions/paperless/review-metadata.ts` —
  `buildAiNoteRationale` + `applyAiNoteToPayload`, gated by `dryRun`); external
  agents must set the same field via `apply_document_metadata` (any DMS back-end) or
  `update_paperless_document` (Paperless only).
- **Backend-agnostic inbox tools (ADR 0003).** `list_dms_inbox`,
  `get_dms_document`, `propose_document_metadata` (dry run), `apply_document_metadata`,
  `set_payment_status`, `match_payment`, and the vocabulary reads
  `list_dms_document_types` / `list_dms_correspondents` / `list_dms_tags`; apply writes
  correspondent, type, tags (`tags_add`/`tags_remove`) and direction by id or exact name,
  creating unknown ones only with `create: true` (`src/frontends/mcp/tools/dms.ts`,
  logic in `src/core/actions/dms/inbox.ts`). The write tools sit behind
  `mcp.allowWrite`. Inbox = Paperless documents with the `tag_ids.inbox` tag; built-in
  DMS documents never reviewed (`ai_extracted_at IS NULL`). `paperless_*` stays and is
  Paperless-specific.
- **Contract tools (ADR 0004).** Reads: `list_contracts`, `get_contract`,
  `match_contract` (candidate bookings + findings missing/returned/changed),
  `list_contract_deadlines` (upcoming notice deadlines, optionally as .ics),
  `suggest_contract_from_document`. Writes behind
  `mcp.allowWrite`: `save_contract`, `archive_contract`, `decide_contract_transaction`,
  `link_contract_document` (generated from the catalog, `src/core/commands/catalog/`; the reads in
  `reads-contacts-contracts.ts`; logic in `src/core/actions/contracts.ts` + the pure rules in `src/core/contracts/`; ledger tables
  since schema v27). Deadlines and findings are derived on every read, never stored.
  - **The row-hash preconditions (ADR 0006 point 7).** The read tools `list_contacts`,
    `list_contracts`, `get_contract` and `list_filings` give every row a `rowHash`; the write
    tools `save_contact`, `remove_contact`, `save_contract`, `archive_contract`,
    `record_filing` and `remove_filing` take an optional `expectedRowHash` — the hash the
    agent read, `null` for "the row must not exist yet", omitted for "write unconditionally". A
    write whose row changed is refused with an MCP error that carries the current hash and row,
    so the agent re-reads and sends it again. See
    [the command layer](command-layer.md#the-row-hash-preconditions-step-1c).
- **Two AI-usage modes, both drawing from `prompts.ts`:**
  - **External** — Claude Code (or another MCP client) drives the workflow through
    the `paperless_*` + `document-workflow` MCP tools, guided by the MCP **prompts**
    below; and the action `review_document_metadata` (CLI, desktop) runs the same rules.
  - **Internal** — the app assistant runs the same review in-process via
    `reviewMetadata()`, consuming `REVIEW_METADATA_SYSTEM_PROMPT_*` directly.
- **Registered MCP prompts** (`src/frontends/mcp/prompts.ts`, read-only, exposed
  regardless of `mcp.allowWrite`; text sourced from `src/core/lib/prompts.ts`):
  - `review_document_metadata` — per-document metadata-review rules + how to drive
    it via the `paperless_*` tools and record the rationale into `ai_note`
    (`getReviewDocumentMetadataPromptText` + `REVIEW_METADATA_MCP_USAGE_NOTE`).
  - `enrich_paperless_documents` — the higher-level batch workflow (select →
    analyze → classify `data_scope` → find related → validate → update + link →
    record `ai_note`; private vs business closing steps)
    (`ENRICH_PAPERLESS_DOCUMENTS_PROMPT`).
