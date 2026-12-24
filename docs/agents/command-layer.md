# The command layer — every write is a command

The rule that stays in ADR 0006: **every write is a command**. This is the developer view of how
that is put together today, and what is still open.

- **An action is a named, versioned write.** `src/core/commands/registry.ts` holds them:
  `defineAction({ name, schemaVersion, input, effects, primaryOnly?, run })` — the name is the
  command's `action`, `schemaVersion` is the version of the input schema (bumped when the input
  changes meaning), `input` is a **zod object**, `effects` says what the action does **beyond** the
  ledger (`local` or `external`, see below) and `run` does the work. `registerAction` refuses a
  second action under one name: two places that mean different things by one command name is a bug.
- **The envelope says WHAT happened, not HOW it travelled** (`src/core/commands/envelope.ts`):
  the command id (a **UUIDv7** — the repo has no helper for it, so `uuidv7()` in that file is the
  one place that knows the layout), the issuing device, the epoch, the action, the schema version,
  the input, the origin and the creation time. `preconditions` (row hashes) are in the shape from
  the start and are **checked** since step 1c — see below.
- **Running a command** (`src/core/commands/execute.ts`, `executeCommand(envelope, deps)`) does
  five things, in this order: **idempotency** (a command id already in the journal is answered
  from the journal and nothing runs — a resent outbox must not book the same edit twice),
  **validation** (an input that does not fit the schema is *rejected* and the action never runs),
  **the preconditions** (the rows the issuing device read must still look the same — otherwise the
  command is a *conflict* and the action never runs either), **the action runs**, and **the
  journal row** (`accepted` with the answer, `rejected` with the reason, `conflict` with the rows
  that changed). A throwing action is journalled as `rejected` and the error goes to the caller
  unchanged.
- **The journal is a table in the ledger** — `command_journal`, ledger schema **v29**
  (`packages/store/src/commands/`): `seq`, `id`, `device`, `epoch`, `base_seq`, `action`, `schema`,
  `input_json`, `origin`, `status`, `answer_json`, `created_at`, `applied_at`. The repo functions
  are `appendCommand`, `getCommandById`, `listCommands` (paged by `seq`) and `maxCommandSeq`.
- **The device id** is a random UUID made once and kept in the app's data directory
  (`src/core/commands/device.ts`, file `device-id`, mode 0600). It is **not a key and not a
  secret** — it names the device in the trail. The device *keys* (ADR 0006 point 15) are a
  different thing and do not live here.
- **The epoch is 0** until a promotion exists (`CURRENT_EPOCH` in `execute.ts`). The epoch guards
  against two primaries (ADR 0006 point 13).

## Who writes through the layer today

The **MCP server's write tools** do (step 1a). Every tool with `readOnlyHint: false` becomes an
action of the same name, `schemaVersion: 1`, with the tool's own zod `inputSchema` as its input
schema; a call runs as a command with a fresh UUIDv7 and leaves exactly one journal row
(`src/frontends/mcp/command-layer.ts`). The origin is `assistant` under `STEUER_ASSISTANT=1` and
`mcp` otherwise. A **read** tool is not a command and leaves no row.

**Where the wrapper sits, and why.** It is installed **after** the approval router and the write
guard, so it wraps the **actual execution** and not the queueing: the first wrapper installed runs
first, so a call that needs approval is queued by the router and returns there — it never reaches
the journal. A queued call is not a command yet. The approved call runs later through the
router's own handle, reaches the guard, and from there the command layer — exactly one row. A read
tool never enters it at all.

The **desktop** does (step 1d-desktop) — see the next section. The **MCP tool names** are the
catalog names since step 2c. The **CLI** is next (step 1d-cli): it is generated from the catalog,
see [cli-from-catalog.md](cli-from-catalog.md). The **web** has not started. `steuer commands`
already *reads* the journal.

## The catalog and `runAction` (step 1d-desktop)

The catalog (`src/core/commands/catalog/`) is the **frontend-independent** half of the layer: one
named, versioned entry per core write, so every frontend writes through the **same** names.

- **A catalog entry** is a `defineAction({ name, description, schemaVersion, input, effects, run })`
  in `catalog/index.ts`. The name is **canonical snake_case**, derived from the core function it
  wraps (`updateEntity` → `update_entity`). `schemaVersion` starts at `1`
  and goes up when the input changes its shape. `input` is a **zod object** whose fields are **named**
  (never positional) and **camelCase**; the entity is always `entityId`. `effects` is `local` or `external`, by
  one rule for every tool: `external` when the action can reach the network, a remote DMS, an
  LLM or spawn a process — and **when in doubt, `external`**.
- **Every entry carries a `description`** — one or two English sentences for an **AI agent**: what
  it changes, what it returns, what it does to the world. The catalog is the **one source for every
  frontend**, and the MCP server will expose every entry as a tool, so the description is the tool's
  description. Every input field carries a zod `.describe()` for the same reason. The
  `description` is a **required** field of `defineAction` — a write without one cannot be registered.
- **The catalog is the ONE source for every frontend.** The MCP server will expose every entry as a
  tool; the CLI will use the same names. A later sub-step (step 1d-mcp-names) maps the MCP tools
  onto the canonical names — the journal replays by **command id**, not by action name, so the rows
  written under a tool name stay replayable.
- **`runAction(name, input, opts)`** (`catalog/run.ts`) is the **only** way a frontend runs a core
  write. It builds the envelope (UUIDv7 id, device, epoch, origin), hands it to `executeCommand` and
  returns the action's answer. It looks the action up in the **catalog first**, then in the registry,
  so a frontend needs **no** registration step. **It does not swallow an error**: a throwing action
  throws through `runAction` **unchanged**, so the call site keeps the error handling it has today.
- **The session seam** (`catalog/session.ts`): a few core writes need the app's `PresenterSession`
  (its caches, its read worker). A session is a **live object** and cannot travel as JSON through an
  envelope, so it is handed over **beside** the input, in the command's **context** — the same seam
  the MCP server uses. `runAction` takes a `context` option; the desktop passes its own session. A
  frontend with no session gets a fresh one from the core: the write still works, it only misses the
  frontend's cache invalidation.
- **Data-shaped twins for the callback-shaped config seams.** The desktop used to hand a **callback**
  to the core (`mutateElsterConfig`, `mutateEstConfig`). A command's input is JSON and a function is
  not JSON — so those writes became **data**: `patch_entity_section` (a JSON merge patch on the
  entity's raw `elster`/`est` section; `null` deletes, an object merges deeply, everything else
  replaces) and `patch_user_settings` for the user's own settings.

### What is NOT routed through the layer

Three desktop writes stay out, each for a reason:

1. **The FinTS sync** (`syncTransactions`) — the action **prompts the person mid-run** for the TAN
   (`src/frontends/desktop/fints-interaction.ts`, reached through `syncFints` → `synchronize`). A
   command must not block on a dialog inside its transaction. The person confirms the TAN in the
   dialog, and only then does the write happen. An agent reaches the same calls through
   `request_bank_fetch` — see "The bank fetch through the app".
2. **The backups** — the child process `--internal-backup` and the sync's startup backup in
   `main.ts`. A backup is not a state edit; it is a copy of the state. It must not journal itself.
3. **`setupPaperlessFields`** (`views/einstellungen/dms-invoicing.ts`) — the one-time setup of the
   Paperless fields. It is not an edit of the app's own state, and it is out of scope for the
   command layer.

And one write that is deliberately **not** a catalog action: **`sendInvoiceEmail`**
(`views/rechnung-versand-dialog.ts`). The SMTP sender is a **frontend-injected** function, and the
core deliberately never loads `@curlew/smtp` (only type-only imports plus `buildMessage`). Making it
a JSON-envelope action would invert that core boundary. Its **two writes** are routed all the
same: `record_invoice_sent` (the manifest note on the invoice) and `record_invoice_mail_attempt`
(the ledger's history row).

### The no-nesting rule

**A core action never calls the catalog or `executeCommand`.** A command runs inside the command
layer; a command inside a command would nest a transaction inside itself — the ledger's
transaction inside its own — and deadlock. The rule is **checked, not remembered**: a test scans
`src/core/actions/**` and `packages/*/src/**` for an import of the catalog or a call of
`executeCommand`/`runAction`, and fails if it finds one. The catalog itself is the one place that
may know the layer — it **wraps** core actions, it is not called by them.

## Catalog tools (step 2a)

The MCP server now exposes the **catalog** as tools: the catalog actions become tools of the
server, not only the hand-written ones. The coverage table
(`app/src/frontends/mcp/catalog-tools.ts`) says, for **every** catalog action, which of the three
states it is in:

| State | What it means |
|---|---|
| `covered: '<tool>'` | a hand-written MCP tool already does this write. The catalog action stays the core's entry; the tool name is the one the server exposes. |
| `generated` | the MCP server **generates** a tool from the catalog action: same name, same description, same zod input schema, same effects. |
| `exempt: '<reason>'` | the action is deliberately **not** exposed. The reason is written down in the table. |

The table has **317 entries** — one per catalog action (173 writes and 144 reads), and a test fails if
an action is missing from it or an entry points at nothing. The current split:

- **289 `generated`** — the rest, including the read actions.
- **28 `exempt`** — `pair_device`, `update_device`, `revoke_device`, `join_device`, `become_main_device`, `discard_pending_change`, `sign_off_filing`, `submit_filing`, `save_entity_dms`, `connect_qonto`,
  `connect_fints`, `save_app_settings`, `patch_user_settings`, `decide_approval_request`,
  `acknowledge_privacy`, `save_entity_invoicing`, `save_eric_home`, `save_keystore_path`,
  `apply_entity_setup`, `patch_entity_section`, `restore_backup`, `config_migrate`,
  `init_archive_key`, `rotate_archive_key`, `setup_eric`, `save_mailbox_password`,
  `delete_mailbox_password`, `manage_elster_pin` (the reasons are in the table).

The table is **derived, not written by hand**: two facts of the action decide the state — a secret
in its input, and the `personOnly` flag. There is no third list to fall behind.

### The three mandatory exemptions

An action is **exempt** when it carries a **secret**, when it is a **twin** of a tool that ADR
0008 reserves for the person, or when it is **person-only**. All three facts are **derived from
the code**, not written down by hand:

- **A secret-bearing action.** The core knows the secret regex
  (`/(pin|password|passwort|secret|token|api_?key|secret_?key)$/i`, the one the command layer uses to
  redact a journal row). `secretFieldsOf(action)` walks the action's **zod schema at every depth**
  and lists the fields whose name matches it. An action with such a field is exempt: a PIN or a
  token that travels through an agent ends up at the model provider.
  - `submit_filing` (`pin`), `save_entity_dms` (`paperlessToken`), `connect_qonto` (`secretKey`),
    `connect_fints` (`pin`).
  - **The one way out is the action's own:** `agentOmitsSecrets: true` plus an explicit
    `agentOmittedFields` list. The tool then EXISTS, and its input schema **drops** those fields —
    the secret is gone, not hidden. The agent cannot pass one (a call that names a dropped field is
    **refused**, not ignored), and the action takes the secret from a store the person filled.
    Without the store it **refuses** and never prompts: a tool call has no terminal.
    `defineAction` refuses the flag without a real secret field to drop, and refuses an omitted
    field the action does not have — the flag cannot lie.
  - Today exactly one action uses it: **`query_tax_account`** drops `pin` (the secret) and
    `keystorePath` (the person's own certificate — an agent that named one would point the query at
    a certificate it picked). The PIN comes from `ELSTER_PIN` or the OS keyring; with neither the
    action refuses and names `manage_elster_pin` as the way to store one.
  - This exempts the **secret rule only**. A person-only action stays out of the agent's reach,
    secret or not.
- **A twin of an approval-gated or withheld tool** no longer exists: every tool is a catalog
  action (PR 7), so there is one name per write and the action carries its own flags. The old
  `twinsOf` name matching is gone.
  - `submit_filing` and `sign_off_filing` are `personOnly` (with a reason) and so never offered.
- **A person-only action.** The action's own flag — see the rule below.

### The person-only rule

An action is **person-only** when only the **person** may run it. The flag lives on the action
itself (`personOnly: true` plus a one-line `personOnlyReason` in `defineAction` — the flag says
"no", the reason says why, and the reason is what a reader checks when the rule is questioned).
An action is person-only when it

- **(a)** changes what the assistant or any agent may do: the autonomy level, the MCP groups, the
  approvals, the write tiers;
- **(b)** records the person's own consent or acknowledgement (a privacy notice, a licence duty);
- **(c)** changes where data or backups go, or how they are encrypted: the backup recipient and
  key, the sync targets, a DMS or remote endpoint;
- **(d)** signs or submits.

The exemption is **derived from the flag**, like the secret check: `mayBeGenerated(action)` refuses
a person-only action whatever the coverage table says, so a person-only action can never reach an
agent. The current person-only actions:

| Action | Criterion | Why |
|---|---|---|
| `save_app_settings` | (a) | writes the autonomy level and the MCP groups — an agent that may change them governs itself. |
| `decide_approval_request` | (a) | decides the assistant's own approval requests — an agent could approve the writes it queued itself. |
| `patch_user_settings` | (a), (c) | the assistant switch and the agent choice, and the backup folder and the backup recipient — the key every encrypted backup is sealed to. |
| `acknowledge_privacy` | (b) | records that the **person** read the tax administration's privacy notice — a licence duty. |
| `save_entity_dms` | (c) | sets the DMS provider and the Paperless endpoint — where the documents go. |
| `save_entity_invoicing` | (c) | sets the mail account the outgoing invoices go out through. |
| `connect_fints` | (c) | sets the FinTS server URL — the remote endpoint the account's data comes from. |
| `connect_qonto` | (c) | stores the bank's API key and decides which bank account the data comes from. |
| `save_eric_home` | (c) | sets the folder the ERiC runtime is loaded from. |
| `save_keystore_path` | (c) | sets the path of the ELSTER certificate — the key pair the return is signed with. |
| `apply_entity_setup` | (c) | writes a new entity with its accounts and sections — a new workspace where the data goes. |
| `patch_entity_section` | (c) | patches the raw `elster`/`est` section — it can hold the endpoints and the keys of the filing. |
| `sign_off_filing` | (d) | the sign-off is the person's declaration. |
| `submit_filing` | (d) | the submission is the person's. |
| `restore_backup` | (c) | restores an archive over the **whole** data directory — where the data comes from and what it replaces is the person's call. |
| `config_migrate` | (c) | assembles the scattered legacy config files into **one** manifest and writes a backup of them — it changes where the configuration lives. |
| `init_archive_key` | (c) | creates the key every encrypted backup is sealed to. |
| `rotate_archive_key` | (c) | replaces that key — the old backups stop opening for everyone but the person. |
| `save_mailbox_password` | (c) | stores the IMAP password of the person's own mailbox. |
| `delete_mailbox_password` | (c) | removes it again. |
| `manage_elster_pin` | (c) | stores the ELSTER PIN in the OS keyring — the credential every filing needs. |
| `setup_eric` | (c) | installs the ERiC runtime and writes its path into the manifest. |

`claim_support_prompt` is **not** person-only: it records that a *dismissible donation note was
shown*, not that the person agreed to anything — the app decides it, the person only sees it. It is
bookkeeping, not consent.

Two of the exemptions are **whole actions** that also carry harmless fields, and they are **not
split** yet. Later — as separate tools — these harmless parts could stand on their own:

- `patch_user_settings` — everything except `aiAssistant`, `aiEngine`, `aiAgentSource`,
  `backup.dir` and `backup.recipient`.
- `save_app_settings` — everything except `settings.assistant.autonomy` and `settings.mcp`.


### How a generated tool works

- **The name** is the catalog's own — `add_time_entry`, `update_entity`, … The tool says what the
  catalog says.
- **The description** is the catalog's `description`, word for word. The catalog is the one source
  for every frontend, so the description is written once for the same reader in all of them.
- **The input schema** is the action's own zod shape. A field that holds **bytes**
  (`z.instanceof(Uint8Array)`) has no JSON form, so it is carried as **base64** — the same pattern
  the catalog's own `import_account_file` uses (`bytesBase64` → `bytes`). The core's schema stays
  untouched; only the MCP wire changes.
- **The effects** come from the **catalog**; there is no second table (`TOOL_EFFECTS` is gone).
- **The annotations**: `readOnlyHint: <effects === 'read'>`, `destructiveHint: false`,
  `idempotentHint: false`, `openWorldHint: <effects === 'external' || (effects === 'read' && network
  === true)>`. The `openWorldHint` of a **read** comes from the read's own `network` flag — see the
  network flag below.
- **The journal**: the generated tools are registered after the wrappers, so the
  approval router, the write guard and the command layer all wrap them. The command layer's action
  is derived **from** the catalog action (same name, same description, same schema version, same
  effects), so a call leaves **exactly one** journal row, under the **catalog's** name, with the
  origin `mcp` (or `assistant`).
- **The autonomy** works like for every other write: under `read-only` the server exposes no write
  tool at all, under `confirm-writes` the call is queued and the person approves it, under `full` an approval-tier
  call runs directly — except what `NEVER_UNATTENDED` names (`request_submission`), `personOnly`
  actions (never generated) and `selfQueueing` ones (they queue themselves). A generated
  tool gets a **tier** from the catalog: a twin of a gated write → `approval`, carries a secret →
  `withheld`, otherwise `autonomous`. The facts are pushed **from the MCP layer into the core**
  (`registerCatalogToolTiers`) — the core decides the tier, the core never imports the catalog (the
  no-nesting rule).

### The approval flag (step 2d)

A write that reaches **out of the app** — mail to a customer, a process on the machine — is not a
write the app may do on its own. So an action can ask for the person's approval **in every autonomy
level**, including `autonomous`. The flag lives on the action itself, next to the person-only flag:

```ts
defineAction({
    name: 'send_recurring_invoice_email',
    approval: true,
    approvalReason: 'sends a mail to the customer - the person decides whether it goes out now',
    …
});
```

`defineAction` refuses the flag without a reason and refuses `approval` together with
`personOnly` — a person-only action is never exposed at all, so an approval for it would be dead
weight.

**The tier comes from the flag, not from a name list.** `catalogToolTier` returns `approval` for an
action whose `approval` flag is set; the MCP layer pushes that fact into the core together with the
other tier facts. The autonomy then asks the **tier**, not a list of tool names: `needsApproval(tool)`
is `writeTierOf(tool) === 'approval'`. That is why a **generated** tool can be gated without a
second list of names — the list would be a second truth that drifts from the catalog.

The current gated action is `send_recurring_invoice_email`: it really sends a mail through the
entity's SMTP account, so the person approves every send. Under `autonomous` the call is **queued**
(`status: 'approval_pending'`), not sent — the test asserts that no journal row appears until the
person approves.

### The read actions (step 2b)

The catalog holds **reads** as well as writes. A read is **not a write with a different label**: it
changes nothing, so it is not a command. A read gets **no id, no envelope, no journal row and no
serialization** — the command layer validates the input against the schema and runs the action, and
that is all.

The journal answers *what changed*. A read changed nothing, so a journal row for it would say
nothing — and it would grow the ledger by one row per question an agent asked. The row would also
have to be replayable, and replaying *"read the tax report for 2025"* a month later would answer a
question about a month ago. So a read is simply not a command, and the two places that could have
journalled one refuse to:

- **`runAction`** short-circuits before the envelope is built: validate → run → return the result.
- **`executeCommand`** refuses to journal an action with `effects: 'read'`, whatever route it was
  reached by. A read that arrives through another way is still not a command.

The catalog's `effects` therefore gained a third value: `'local' | 'external' | 'read'`.

| Read action | The CLI command it mirrors | The core function both call |
|---|---|---|
| `est_report` | `elster est report` | `estReport` |
| `ustva_report` | `elster ustva report` | `aggregateUstvaDerPeriode` + `buildReportJson` |
| `euer_report` | `elster euer report` | `euerReportByTransactions` |
| `uste_report` | `elster uste report` | `usteReport` |
| `gewst_report` | `elster gewst report` | `gewstReport` |
| `feststellung_report` | `elster feststellung report` | `feststellungReport` |
| `aufgabebilanz_report` | `elster aufgabenbilanz report` | `aufgabebilanzReport` |

Every read **calls the same core function the CLI calls** — the numbers an agent sees are the
numbers the person sees, not a second implementation that drifts. The entity and the account scope
are resolved in the **core** the way the CLI resolves them: an explicit `--entity` wins (and fails
loudly when it does not exist), else the default entity for the kind; the account scope is the
explicit `--account-key`, else the entity's own accounts expanded against the store's real keys —
never a blanket sum over `camt:*`.

A read returns **structured data**, not formatted text: the whole report, field by field, so an
agent can ask about a single figure instead of parsing a table. Every input field carries a
`.describe()` — an agent that gets a field without a description has to guess.

**A read tool on the MCP server.** A generated read tool gets `readOnlyHint: true`, so the write guard
and the approval router leave it alone. It gets **no write tier** (`catalogToolTier` returns `null`
for a read) — under `confirm-writes` a tiered write would put a plain question to the person, and a
read must never ask the person for permission to look.

### The network flag of a read (step 2d, slice 2)

A read is not automatically a local one: `elster ustva report` asks Paperless for the invoices, and
`list_qonto_statements` asks Qonto for the transactions. The MCP specification has an annotation for
exactly this — `openWorldHint` — and the client is meant to rely on it.

So a read says **on its own action** whether it leaves the machine:

```ts
defineAction({
    name: 'list_qonto_clients',
    effects: 'read',
    network: true, // ← it asks Qonto
    …
});
```

- **`network` is REQUIRED on every read.** `defineAction` throws when a read has no `network` flag and
  throws when a **non**-read carries one. The reason is that `openWorldHint` must be **derived**:
  a read whose flag is missing would make the annotation a guess, and a guess in the wrong
  direction is the one that costs something — a client that believes a tool is local when it is not.
- **The MCP layer keeps no list of its own.** `catalog-registry.ts` reads
  `action.network` and turns it into the annotation:
  `openWorldHint = action.effects === 'external' || (action.effects === 'read' && action.network ===
  true)`. A second list of "which reads reach the network" would be a second truth that drifts from
  the catalog.
- **The current split**: **144 reads** — **68 reach the network**, **76 stay on the machine**.

| | Reads | Count |
|---|---|---|
| `network: true` | the Paperless and Qonto lookups, the reports that ask the DMS for invoices, `check_apis`, `suggest_zve`, the ELSTER XML builds except the ESt | 68 |
| `network: false` | the ledger, the manifest, the config, the store, the time entries, the projects, the approvals, the journal, the ESt report and the ESt XML build, the ERiC checks | 76 |

The **ERiC checks are local reads**: ERiC is a library that is loaded from disk, it asks no server
and needs no PIN. The **ELSTER XML builds** are network reads where they aggregate the invoices
from Paperless — the ESt is the exception, it reads the store only.

### The secret rule for reads (step 2d, slice 2)

The secret rule above is about the **input**: an action that carries a secret is exempt, because the
secret would travel to the model provider. A **read** has no such input — but its **answer** can
carry one. `config show` answers with the whole configuration, tokens and PINs included, and Paperless'
mail accounts answer with the **IMAP password**.

So a read whose answer may carry a secret must not be generated — **unless** the secret is taken
out of the answer first. The two cases here are **stripped**, not exempted:

- **The Paperless mail accounts** (`list_paperless_mail_accounts`, `get_paperless_mail_account`) —
  the answer runs through `withoutMailAccountPasswords`, which drops every `password` field at every
  depth. The answer says which mailbox is set up and where it fetches from; it never carries the
  credential. A test asserts the field is **absent** and that the secret does not appear anywhere in
  the answer.
- **The configuration** (`show_config`) — the answer runs through the core's `redactSecrets`, the
  same function the journal uses. A test asserts that a manifest with a Paperless token does not
  answer with it.

`belege mail-konfig anzeigen` needed no strip: `mailEingangStatus(entityId, hasStoredPassword)` answers
with a **boolean** (`passwortGespeichert`), never with the password itself.

### The reads of the second 2d slice

The second slice of step 2d closes every gap that is a **read**. **59 new actions** — 58 reads and
one write (`trash_paperless_document`) — each one the **same core function the CLI calls**:

| Group | The new actions |
|---|---|
| The approvals and the journal | `list_approval_requests`, `get_approval_request`, `list_command_journal`, `get_command_journal_entry` |
| The projects and the time | `list_projects`, `get_project`, `list_project_rules`, `list_time_entries`, `time_report`, `current_time_tracking` |
| The ledger and the configuration | `ledger_status`, `show_config`, `validate_config`, `check_apis`, `show_mail_config` |
| The money and the financing | `build_revenue_listing`, `get_tax_account_report`, `compute_financing_need`, `compute_household_budget`, `compute_financing_scenarios`, `compute_financing_documents` |
| The exports | `camt_export_summary`, `camt_export_list`, `camt_export_search`, `qonto_export_summary`, `qonto_export_list`, `qonto_export_search` |
| The Paperless lookups | `list_paperless_correspondents`, `get_paperless_correspondent`, `list_paperless_custom_fields`, `get_paperless_custom_field`, `get_paperless_document_type`, `get_paperless_tag`, `list_paperless_mail_accounts`, `get_paperless_mail_account`, `list_paperless_mail_rules`, `get_paperless_mail_rule`, `list_paperless_processed_mail`, `get_paperless_processed_mail_item`, `get_paperless_document_assignment`, `get_paperless_task`, `find_duplicate_invoices` |
| The Qonto lookups | `get_qonto_organisation`, `list_qonto_bank_accounts`, `get_qonto_bank_account`, `list_qonto_clients`, `list_qonto_invoices`, `list_qonto_statements`, `get_qonto_statement` |
| The ELSTER XML | `generate_ustva_xml`, `generate_euer_xml`, `generate_uste_xml`, `generate_gewst_xml`, `generate_feststellung_xml`, `generate_est_xml`, and the six `validate_*_eric` |

Three decisions worth spelling out:

- **The XML builds answer with the XML itself, not with a path.** The CLI's `generate-xml` writes the
  string to a file; an agent cannot use a file it cannot see, and handing over a path would turn a
  read into a write. The answer is `{ xml: '…' }` — the very string the CLI writes.
- **The ERiC checks answer even when ERiC is not installed.** The answer is always
  `{ available, valid, … }`: `available: false` says *the checker was not there*, which is a
  different thing from *the form is wrong*. A missing commercial library must not throw.
- **`trash_paperless_document` is a write, not a read.** The trash removes the document from the
  lists, so the action is `effects: 'external'` and the MCP server exposes it with
  `readOnlyHint: false` — the write guard and the approval router treat it like every other write.
  A **restore from the trash** does not exist in the CLI or the core yet: that is a follow-up.

**The scope caveat.** A read that runs *inside* a local write sees that write's uncommitted data,
because the write's transaction is still open. A read that runs on its own sees the committed
state. That is deliberate: the write's own report should show what the write just changed.

### The actions of the third 2d slice

The third step-2d slice closes the gaps that stay **inside the workspace**: the local writes and
the **plans** the person has to agree to. Nineteen new actions, each one the **same core function
the CLI calls**:

| Action | The CLI command | Effects | Gate |
|---|---|---|---|
| `ledger_init` | `ledger init` | `local` | — |
| `ledger_import` | `ledger import` | `local` | refuses without `force` |
| `seed_demo` | `demo seed` | `external` | refuses a foreign target without `force` |
| `config_migrate` | `config migrate` | `local` | **`personOnly`** |
| `est_intake_haushalt` | `elster est intake-haushalt` | `local` | — |
| `est_intake_kinderbetreuung` | `elster est intake-kinderbetreuung` | `local` | — |
| `record_classification_decision_with_log` | `elster reclassify` | `local` | — |
| `tax_return_plan` | `elster wizard` | `local` | — |
| `est_pruefblatt` | `elster est pruefblatt` | `local` | — |
| `aufgabebilanz_export` | `elster aufgabebilanz export` | `local` | — |
| `suggest_projects` | `projects suggest` | `read` | — |
| `financing_loan_plan` | `finanzierung darlehen` | `read` | — |
| `financing_mix` | `finanzierung mix` | `read` | — |
| `financing_max_loan` | `finanzierung tragbar` | `read` | — |
| `reconcile_store_batch` | `reconcile store` | `local` | — |
| `import_time_csv` | `time import` | `local` | — |
| `outgoing_invoice_pdf` | `invoices self pdf` | `external` | — |
| `outgoing_invoice_xml` | `invoices self xml` | `local` | — |
| `notify_deadlines` | `fristen notify` | `local` | — |

Five decisions worth spelling out:

- **A file-producing action names its file; it never carries it.** The PDF, the XML, the Prüfblatt
  and the EÜR annex are written to a path — the caller's `outputPath`, else the workspace's
  `exports/` directory — and the answer says **path, size and a one-line summary**. The body never
  travels as base64 through the journal and the model's context; a path is what the person can
  open.
- **Two actions refuse without an explicit flag.** `ledger_import` overwrites the ledger's rows, and
  `seed_demo` writes into a directory that is not the demo one. Both refuse and say what `force`
  would do — a bulk write is never a guess.
- **`config_migrate` is person-only** (criterion c): it assembles the scattered legacy config files
  into **one** manifest and writes a backup of them, so it changes where the configuration lives.
  The parity row is therefore a **catalog** row — the CLI command runs it, the MCP tool does not
  exist.
- **The financing calculations are reads.** `finanzierung darlehen|mix|tragbar` compute a plan but
  change nothing, so they are `effects: 'read'` with `network: false` — no id, no envelope, no
  journal row.
- **`notify_deadlines` needs no approval.** The desktop notification stays on this machine, and an
  approval request is itself a notification: asking with one whether to send another would only
  double it. So it is a plain `local` write.

**The demo seed moved into the core.** The CLI's `demo seed` held the seeding logic itself; the
action needs the same logic, so it was **moved** to `src/core/actions/demo-seed.ts` and the CLI
calls it now. No logic is written twice — that is the rule the whole slice follows.

### The actions of the fourth 2d slice (the external gaps)

The fourth slice closes the gaps that reach **out** of the app — the mailbox, Paperless, INWX,
Qonto, the transaction sync, the filing protocol and the cross-system match. **19 new actions**,
each one the **same core function the CLI calls**:

| Action | The CLI command | Group | Effects | Gate |
|---|---|---|---|---|
| `setup_mailbox` | `belege mail-konfig setzen` | `workspace` | `local` | — |
| `remove_mailbox` | `belege mail-konfig entfernen` | `workspace` | `local` | — |
| `delete_mailbox_password` | `belege mail-passwort loeschen` | `workspace` | `local` | **`personOnly`** |
| `list_paperless_document_types` | `paperless document-types` † | `paperless` | `read` (`network: true`) | — |
| `list_paperless_tags` | `paperless tags` † | `paperless` | `read` (`network: true`) | — |
| `setup_paperless_fields` | `paperless setup-fields` | `paperless` | `external` | — |
| `extract_incoming_invoice_fields` | `paperless extract-invoice-fields-incoming` | `paperless` | `external` | — |
| `extract_outgoing_invoice_fields` | `paperless extract-invoice-fields-outgoing` | `paperless` | `external` | — |
| `merge_duplicate_invoices` | `paperless find-duplicates-incoming` / `-outgoing` | `paperless` | `external` | **`approval`** |
| `import_amazon_receipts` | `paperless import-amazon` | `paperless` | `external` | — |
| `list_inwx_invoices` | `invoices inwx list` | `invoices` | `read` (`network: true`) | — |
| `download_inwx_invoices` | `invoices inwx download` | `invoices` | `external` | — |
| `import_inwx_invoices` | `invoices inwx import` | `invoices` | `external` | — |
| `update_inwx_invoices` | `invoices inwx update` | `invoices` | `external` | — |
| `update_qonto_invoice` | `qonto invoice update` | `qonto` | `external` | — (a draft reaches nobody) |
| `send_qonto_invoice` | `qonto invoice send` | `qonto` | `external` | **`approval`** |
| `sync_transactions` | `transactions sync` | `transactions` | `external` | — |
| `import_filing_protocols` | `filing import-protokoll` | `filing` | `local` | — |
| `match_qonto_paperless` | `sync match-qonto-paperless` | `reconcile` | `external` | — |

† The two Paperless **lookups** were once covered by hand-written MCP tools
(`paperless_list_document_types`, `paperless_list_tags`). Step 2c PR 3 deleted them; the catalog
actions `list_paperless_document_types` and `list_paperless_tags` call the **same core functions**
the CLI calls, and without a page they return the whole list, as the hand tools did (so did
`list_paperless_correspondents`, which replaces `paperless_list_correspondents`). No aliases.

Seven decisions worth spelling out:

- **No action takes a credential.** The mailbox password lives in the OS keyring and the person
  types it into the app; the INWX and the Qonto credentials come from the environment. So
  `setup_mailbox` stores the **server, the folder and the filters** and answers with
  `passwortGespeichert` — whether one is stored, never the password. `list_inwx_invoices` reads
  `INWX_USERNAME`/`INWX_PASSWORD` itself; the credentials are never an input field.
- **The stored password is the person's.** `delete_mailbox_password` is `personOnly` (criterion a):
  the keyring entry is the person's own credential, so the parity row is an exemption
  (`person-only: delete_mailbox_password - …`), not a mapping.
- **Two writes wait for the person.** `send_qonto_invoice` sends a mail to a customer and
  `merge_duplicate_invoices` moves documents to the trash — both `approval: true` with a reason.
  The merge also keeps a `dryRun`, so the groups can be listed before anything is changed.
- **A TAN is the person's, so off the terminal the FinTS accounts are not asked.** On the CLI the
  terminal asks for the TAN, so `sync_transactions` syncs every account there. Everywhere else it runs the
  Qonto sync and **skips** the FinTS accounts entirely — the bank is not even asked — and names
  them in `needsPerson`. The core gained a `skipFints` option for it, because a sync that stalls
  on a dialog nobody is there to answer is worse than one that says what is left to do.
- **A file-producing action names its file.** `download_inwx_invoices` writes into the caller's
  `outputPath`, else the workspace's `exports/` directory, and answers with the path, the size and
  a one-line summary — never the file's body.
- **Two rows became exemptions, not gaps.** `elster datenschutz` acknowledges the privacy notice
  and is `personOnly` (`acknowledge_privacy`), and `belege mail-passwort loeschen` deletes the
  keyring entry — both are the person's own act. They were never gaps; they were rows that pointed
  at nothing.
- **The cross-system match moved into the core.** The CLI's `sync match-qonto-paperless` held the
  matching logic itself, so it was **moved** to `src/core/actions/sync/auto-match.ts`
  (`runAutoMatch`, with `getImportBlockReason` and `shouldSkipLinkBecauseAmountMismatch`) and the
  action calls it. The step-by-step mode of the old command is gone: `dryRun` lists the matches.

### The actions of the first 2d slice

The first step-2d slice closes the gaps that the parity table found in four corners. Eleven new
actions, each one the **same core function the CLI calls**:

| Action | The CLI command | Effects | Gate |
|---|---|---|---|
| `record_zve` | `zve record` | `local` | — |
| `remove_zve` | `zve remove` | `local` | — |
| `suggest_zve` | `zve suggest` | `read` | — |
| `list_recurring_schedules` | `invoices recurring list` | `read` | — |
| `list_due_recurring_invoices` | `invoices recurring due` | `read` | — |
| `send_recurring_invoice_email` | `invoices recurring email` | `external` | **`approval`** |
| `list_import_batches` | `transactions imports` | `read` | — |
| `undo_import_batch` | `transactions undo-import` | `local` | — |
| `list_backups` | `backup list` | `read` | — |
| `create_backup` | `backup create` | `external` | — |
| `restore_backup` | `backup restore` | `external` | **`personOnly`** |

Three of them carry a decision worth spelling out:

- **`send_recurring_invoice_email`** really **sends**: it goes out through the entity's SMTP
  account, with the password from the keyring. The caller picks neither the recipient nor
  the text: it repeats the `to` and the `digest` of `preview_recurring_invoice_email`, so the approval
  shows where the mail goes, and a mail that changed since is refused. The mail goes the desktop's way: PDF attached, copy in the Sent folder, entry in the mail history; a draft or
  a cancelled invoice is refused. Because a mail leaves the app, the action is `approval`-gated.
- **`create_backup`** runs the **configured** backup: the configured directory and the configured
  recipient, both from the settings. The caller chooses neither, so an agent cannot send a copy of
  the data to an address of its choosing. It is `external`, because it writes outside the data
  directory (and spawns the encryption when a recipient is set).
- **`restore_backup`** is **person-only** (criterion c): it replaces the **whole** data directory
  with an archive, so where the data comes from and what it overwrites is the person's call. The
  parity row is therefore a **catalog** row — the CLI command runs it, the MCP tool does not exist.

### The CLI parity table (step 2b)

`app/src/frontends/cli/parity.ts` holds the **CLI↔MCP parity table**: for every **CLI leaf
command** — the way a person types it (`elster est report`) — it says what the MCP server offers.
The table sits **next to the CLI it describes**, because it is a statement about the CLI's own
surface.

Every row is one of four kinds:

| Row | What it means |
|---|---|
| `{ catalog: '<action>' }` | the catalog action exists, and the **generated CLI command** always runs it. |
| `{ tool: '<tool>' }` | a hand-written MCP tool already does this. |
| `{ exempt: '<category>: <reason>' }` | deliberately not exposed. The category is one of `person-only`, `local-file`. |
| `{ gap: '<one line>' }` | nothing on the MCP side yet — the gap this slice is closing down. |

A `catalog` row means the **CLI command** runs the action — always, without exception. It does
**not** mean the MCP server exposes a tool for it: an action that is person-only, or that carries
a secret and does not say `agentOmitsSecrets`, is withheld from the agent. The two facts live in
two places on purpose — the parity table is about the CLI, the coverage table is about the agent.

A `catalog` or a `tool` row may carry **`writes: true`**: the CLI command **changes** something.
A row without the flag is a command that only reads. The flag is what makes the table honest about
the one mistake that matters — a command that writes must not point at a **read-only** tool.
`zve record` once pointed at `elster_zve`, a tool that only reads the zvE, so an agent could
"record" a value and nothing happened. The write check below makes that mistake fail the build.

The table has one row per **hand-written** CLI leaf command, and shrinks with them: the generated
commands need no row (see `cli-from-catalog.md`). The CLI column of the tables above keeps the name a
command had when its action was made. The current split:

- **43 `catalog`** — the command goes through a catalog action.
- **0 `tool`** — every command has a catalog action now.
- **3 `exempt`** — `mcp`, `web` and `serve`, all `local-file`.
- **0 `gap`** — none left.

**What an exemption has to survive.** An exemption is a **claim** that an agent cannot meaningfully
do the command, so the claim has to survive one question: *could an agent do this, somehow, with the
tools the MCP server offers?*

- If the **data or the effect** would be useful to an agent, the row is a **gap**, not an exemption. A
  gap is a to-do; an exemption is a decision. Deciding "nobody may do this" to make the ratchet look
  good is exactly the failure the table exists to prevent.
- If a **file** is the obstacle, the obstacle is usually the *path*, not the content: the MCP server
  runs on the person's own machine, so an agent can hand over the file's **content** (base64, the
  way `import_account_file` does) and the import runs. A path argument is a CLI-shaped detail, not a
  reason to hide the capability. So every import and export of readable data is a gap or a mapping —
  never a `local-file` exemption.
- If the CLI **prompts**, the capability may still be reachable non-interactively (`--auto`,
  `--dry-run`). Where it is, the row names the tool that does it. Where it is not, the row is a gap.
- `local-file` is therefore the **narrowest** category: it covers the commands whose whole point is
  a file the person handles by hand — a calendar feed their calendar app subscribes to, a backup
  archive in their own data directory.

A **TAN** is not an exemption either: the MCP server already exposes the TAN-requiring FinTS calls
(`plan_fints_statements`), because the agent triggers the call and the **person** approves the
TAN on their phone — out of band. So the FinTS and the account sync are gaps, not exemptions.

The reasons are written in **English**: the code is English, and a reason is read by whoever
maintains the table next.

**How the leaf commands are enumerated.** The table's keys must come from the **CLI itself**, not
from a list someone typed — a hand-written list drifts the moment a command is added, renamed or
removed, and the drift is invisible. So `app/src/frontends/cli/leaf-commands.ts` walks the **real**
yargs tree: it takes the same `CommandModule` objects `main.ts` registers, drives their `builder`
functions against a recording yargs instance and collects the commands. A command is a **leaf** when
it has no subcommand of its own — a group (`elster`) only dispatches, so the leaf below it
(`elster est report`) is the command the person actually runs. Positional arguments are stripped
(`bank-account <id>` → `bank-account`) and the `$0` default marker is dropped.

`main.ts` therefore exports the command modules as `CLI_COMMAND_MODULES` and registers them with
one `.command(CLI_COMMAND_MODULES)` — the same 34 modules in the same order as before, but now the
tree can be walked by the test.

**The ratchet.** `MAX_PARITY_GAPS` is the number of `gap` rows at the end of this slice: **0**. A
later slice may **lower** it, never raise it. The test fails if the gap count rises above it — so
a new CLI command without an MCP counterpart is caught the moment it is added, and the number only
ever goes down. The one move that raises it is a gap that was **hidden** behind a wrong row: the
write check below finds those.

**The test** (`app/tests/unit/frontends/cli-parity.test.ts`) makes the table trustworthy:

- **(a)** the table's keys are **exactly** the leaf commands of the real CLI tree — a command
  added, renamed or removed shows up as a missing or unknown row;
- **(b)** every `catalog` row names an action that really exists. The action must be offered to an
  agent **only if** it may be: a person-only action and an action carrying a secret (without
  `agentOmitsSecrets`) are **not** registered as a tool — and the test asserts exactly that, in
  both directions. A `tool` row names a tool that really is exposed on the **real** MCP server (the
  list comes from the real registration code, not from a constant);
- **(c)** every `exempt: person-only` row names a catalog action that carries `personOnly`;
- **(d)** the gap count never rises above `MAX_PARITY_GAPS`;
- **(e)** the **write check**: a row with `writes: true` never names a read-only target (a catalog
  action with `effects: 'read'`, a tool with `readOnlyHint: true`), and a read-only target is never
  reached by a row that claims to write. The target's own annotation decides — not a second list.

A `catalog` row is about the **CLI**: the command runs the action. Whether an agent may run it
too is the coverage table's business (`src/frontends/mcp/catalog-tools.ts`), and the two facts live
in two places on purpose.

### How to add an action

1. Write the action in `catalog/index.ts` with a name, a `description` and a zod `input`.
2. Add it to `CATALOG_COVERAGE` in `catalog-tools.ts` with its state. The test fails if you forget.
3. If it carries a secret or is a twin of a gated tool, write the reason into the `exempt` entry —
   the test checks the state, not the prose, but the prose is the decision.
4. If it falls under the person-only rule, set `personOnly: true` **and** `personOnlyReason` on the
   action itself. `defineAction` refuses the flag without the reason, and `mayBeGenerated` refuses
   the action whatever the table says.
5. If it reaches **out of the app** and the person must say yes before it runs, set `approval: true`
   **and** `approvalReason`. The tier comes from the flag, so the action is gated in every autonomy
   level — including `autonomous`.

### How to add a CLI command

A new CLI command is a **parity event**, whether or not anybody thought about the MCP side:

1. Add the command to the CLI tree (the module that owns it).
2. Add its row to `CLI_PARITY`: `{ catalog: '<action>' }` if the command writes through a catalog
   action, `{ tool: '<tool>' }` if a hand-written tool already does it, or `{ gap: '<one line>' }` if
   nothing does it yet. Add **`writes: true`** when the command changes something — the write check
   compares it with the target's own annotation.
3. If the command cannot and should not reach an agent (a PIN, a password, an interactive prompt, a
   file only the person handles, an act the person alone may do), use
   `{ exempt: '<category>: <reason>' }` with one of the two categories — `person-only` or
   `local-file` — and write **why**, in the row. Before you exempt anything, ask the question from
   above: *could an agent do this somehow?* If the data or the effect would be useful to an agent,
   it is a `gap`, not an exemption.
4. Run the test. If the new command adds a `gap`, `MAX_PARITY_GAPS` fails — that is the ratchet
   doing its job: either close the gap (add the catalog action and the tool) or state the gap
   explicitly **and** raise the number in the same commit, with the reason in the commit message.
   If the write check fails, the row points at a **reader** for a command that writes: either name
   the tool that really writes, or make the row a gap.

### The tool counts

- **Before**: 108 hand-written MCP tools.
- **After**: **282 generated** tools — one per catalog action that is exposed. The 22 exempt
  actions (person-only, or carrying a secret without `agentOmitsSecrets`) are not exposed at all.

The generated tools appear in the settings UI **under the group of the domain they serve** — there is
no „Katalog" group any more. Every group is switchable, and the switch takes the generated tools of
that group with it. The table that says which action is in which state is
`app/src/frontends/mcp/catalog-tools.ts`.

### The groups and their size (issue #304)

A **group** is a domain. Every tool is a catalog action, and a group holds the catalog actions
that serve its domain — so a switch means one thing: a person who turns a domain off loses that
domain's tools, whichever of the two kinds they are.

| Group | Tools | What it holds |
|---|---:|---|
| `dms` | 25 | the document management system: the inbox, the classification, the link to a transaction |
| `paperless` | 26 | Paperless: the correspondents, the tags, the document types, the mail rules |
| `qonto` | 13 | Qonto: the organisation, the bank accounts, the clients, the invoices, the statements |
| `transactions` | 16 | the transactions: the CAMT/Qonto import, the exports, the FinTS connection |
| `reconcile` | 14 | the reconciliation: the store-side matching, the filing record |
| `documentWorkflow` | 10 | the document rules: the mail fetch, the rules a document follows |
| `crossSystem` | 6 | the rules that cross the systems: the needle lists, the expense rules |
| `elster` | 39 | the tax reports: ESt, USt-VA, EÜR, UStE, GewSt, the income listing |
| `invoices` | 33 | the outgoing invoices: the drafts, the schedules, the reminders, the sends |
| `contacts` | 4 | the contacts: save, remove, import |
| `contracts` | 9 | the contracts: save, archive, the link to a document or a transaction |
| `workspace` | 35 | the workspace itself: the manifest, the settings, the journal, the backups |
| `projects` | 20 | the projects, the project rules and the time tracking |
| `filing` | 26 | the ELSTER filing: the XML, the ERiC validation, the sign-off, the submission |
| `financing` | 7 | the financing and the household budget |
| **Total** | **282** | |

The largest group holds **39** tools — well below the limit of **45** a group may reach before it
has to be split. One split was made to get there:

- **`elster` → `filing`.** The filing is a workflow of its own (snapshot → sign off → submit), not
  part of the tax reports. The filing tools moved into their own group, and the XML/ERiC catalog
  actions followed them. The tax reports stayed together — they are one workflow, and each of them
  reads the ledger the same way.

Three clusters had **no home** and became new groups: the **workspace** (the manifest, the settings,
the journal, the backups — the things that configure the app itself), the **projects** (the
projects, their rules and the time tracking) and the **financing** (the financing need, the
household budget, the scenarios). The **filing** was the fourth. The consolidations went the other
way: the reminders joined the **invoices**, the bank statements joined the **transactions**, the
backups joined the **workspace**.

The catalog holds **317 actions** now: **173 writes** (93 `local`, 80 `external`) and **144 reads**
(68 with `network: true`, 76 with `network: false`). The coverage table has **317 entries** — 289
`generated`, 28 `exempt`.

### Still open

- **Step 2c — one path, no aliases** (issue #304). The hand-written MCP tools go away; the
  generated path is the only path, and the catalog's names are the tool names. There are **no
  aliases**: a tool that disappears is gone, and an agent reads the tool list instead of
  remembering a name. Every guard a hand-written tool carries must therefore be a property of the
  catalog ACTION first — that was PR 0 (below). The deletions are cut by domain:

  | PR | Scope |
  |---|---|
  | 0 | the guards become action fields (done; no tool deleted) |
  | 1 | contacts and contracts: add the missing reads, delete the 12 tools |
  | 2 | reconcile-store, transactions and the filing register: delete the 14 tools |
  | 3 | qonto, cross-system and paperless: add the reads, drop the 3 duplicates, delete 17 |
  | 4 | dms and document-workflow: one action for plan + apply, the document rules, delete 21 |
  | 5 | invoices: reads, e-invoice, `doppelzahlung_decide`, delete 16 |
  | 6 | elster: the decision/list pairs, delete 23 |
  | 7 | filing and meta: `request_submission` becomes an action (`selfQueueing` + `neverUnattended`); `assistant_await_approval` stays a protocol tool of the MCP frontend (`approvals.ts`); then `tools/`, `GROUP_REGISTRARS`, `TOOL_EFFECTS` and the name tables are deleted (done) |

  PR 3 is done. Renames: `paperless_search_documents` → `search_paperless_documents`,
  `paperless_get_document` → `get_paperless_document`, `paperless_update_document` →
  `update_paperless_document`, `paperless_upload_document` → `upload_paperless_document`,
  `paperless_create_correspondent` → `create_paperless_correspondent`,
  `paperless_get_processing_status` → `get_paperless_processing_status`,
  `qonto_search_transactions` → `search_qonto_transactions`, `qonto_get_transaction` →
  `get_qonto_transaction`, `qonto_finalize_invoice` → `finalize_qonto_invoice`. Unchanged:
  `match_transaction_to_document`, `push_document_to_qonto`, `get_reconciliation_status`,
  `create_outgoing_invoice_draft`. `qonto_get_account_summary` is dropped: `get_qonto_organisation`
  returns the same organisation with its `bank_accounts` (balances included) and
  `list_qonto_bank_accounts` lists them. Inputs are camelCase now (`documentId`, `pageSize`, …);
  answers keep their snake_case keys. `finalize_qonto_invoice` now carries `approval` (it was
  an autonomous hand-written tool): a finalized invoice has its number and is legally issued, so
  the person decides, as for `send_qonto_invoice` and `cancel_outgoing_invoice`.
  `cancel_qonto_invoice` (#328) follows the same pattern: preview by default, `confirm`, `approval`.

  PR 4 is done. Renames: `dms_list_inbox` → `list_dms_inbox`, `dms_get_document` → `get_dms_document`,
  `dms_list_{document_types,correspondents,tags}` → `list_dms_{…}`, `dms_propose_metadata` →
  `propose_document_metadata`, `dms_apply_metadata` → `apply_document_metadata`,
  `dms_set_payment_status` → `set_payment_status`, `dms_match_payment` → `match_payment`,
  `dms_{plan,apply}_reconcile_open_items` → `{plan,apply}_reconcile_open_items`,
  `dms_{plan,apply}_fints_statements` → `{plan,apply}_fints_statements`, `dokumentregeln_list` →
  `list_document_rules`, `dokument_herkunft` → `get_document_origin`, `dokumentregel_merken` →
  `add_document_rule`, `dokumentregel_entfernen` → `remove_document_rule`. Reused:
  `belege_mail_abrufen` → `mail_fetch` (gained `dryRun`), `belege_mail_status` → `show_mail_config`.
  German catalog actions renamed: `save_dokument_regeln` → `save_document_rules`,
  `remember_dokument_regel_from_document` → `remember_document_rule_from_document`,
  `nimm_dokument_regel_zurueck` → `undo_document_rule`. Plan and apply stay two actions: a plan is a
  read, an apply a write.

  PR 5 is done. Renames: `invoices_e_rechnung_lesen` → `read_e_invoice`, `invoices_capabilities` →
  `get_invoice_capabilities`, `invoices_list` → `list_outgoing_invoices`, `invoices_get` →
  `get_outgoing_invoice`, `invoices_suggest_paid` → `suggest_paid_invoices`,
  `invoices_doppelzahlung_list` → `list_duplicate_payments`, `invoices_doppelzahlung_decide` →
  `decide_duplicate_payment`, `invoices_project_get` → `get_invoice_project`,
  `forderungen_list` → `list_receivables`. Reused (the action already existed): `invoices_create_draft`
  → `save_outgoing_invoice_draft` (gained the project's open hours as `withTime`, so it is a
  superset of the tool), `invoices_project_set` → `set_invoice_project` / `clear_invoice_project`
  (two actions instead of the tool's one), `invoices_delete_draft` → `delete_outgoing_invoice_draft`,
  `invoices_finalize` → `finalize_outgoing_invoice`, `invoices_mark_paid` →
  `mark_outgoing_invoice_paid`, `invoices_cancel` → `cancel_outgoing_invoice`,
  `forderungen_mahnung_versandt` → `mark_reminder_sent`. The logic moved to the core
  (`core/actions/invoices/{e-invoice-read,doppelzahlung-view,project-assignment,draft-create}.ts`).
  `cancel_outgoing_invoice` keeps the APPROVAL tier through the action's own `approval` flag — it
  is no longer a twin of a hand-written tool. `finalize_outgoing_invoice` now carries `approval`
  as well (it was an autonomous tool): a finalized invoice has its number and is legally issued,
  as with `finalize_qonto_invoice`. No German catalog action had to be renamed in this area.

  PR 6 is done. The 23 hand-written tools of `tools/elster.ts` are gone; the ELSTER group is
  generated. Renames: `elster_euer_report` → `euer_report`, `elster_explain_figure` →
  `explain_figure`, `elster_feststellung_datenblatt` → `feststellung_report`, `elster_gewst_report`
  → `gewst_report`, `elster_uste_report` → `uste_report`, `elster_stammdaten` → `read_master_data`,
  `elster_cross_checks` → `compute_cross_checks`, `elster_decision_log` → `read_decision_log`,
  `elster_period_status` → `read_period_status`, `frei_verfuegbar` → `calculate_available_funds`,
  `hinweise_list` → `list_hints`, `hinweise_ok` → `mark_hint_done`, `buchungen_zu_pruefen` →
  `list_bookings_to_review`, `buchung_bestaetigen` → `confirm_classification`,
  `erstattungen_list` → `list_refunds`, `aufteilungen_list` → `list_splits`, `projekt_ergebnis` →
  `show_project_result`, `laufende_kosten_list` → `list_recurring_costs`. Reused (the action
  already existed): `buchung_aufteilen` → `save_split` / `unassign_split`, `projekt_zuordnen` →
  `assign_project` / `unassign_project`, `erstattung_entscheiden` → `link_refund` /
  `reject_refund_candidate` (the „yes" and the „no" branch are two actions now; the take-back is
  `resolve_refund`), `record_classification` → `record_classification_decision` /
  `remove_classification_decision`. The logic moved to the core
  (`core/actions/elster/elster-views.ts` — the entity resolution and the presenter wrappers) and
  the new actions live in `core/commands/catalog/elster-actions.ts`. The capability guard moved
  with the tools: `TAX_ONLY_TOOLS` holds no ELSTER entry any more, because the six actions that
  need one carry `requiresCapability` themselves. The tier is derived from the catalog, so
  `AUTONOMOUS_TOOLS` holds no ELSTER entry any more either. Inputs are camelCase now
  (`entityId`, `transactionId`, `originalTransactionId`, `decidedBy`, `figure`, `beforeFiling`,
  `all`, `interval`, `status`, `key`, …); the answers keep their keys. The English vocabulary of
  the new actions maps to the German core keys inside the module (`INTERVAL_OF`, `STATUS_OF`). No
  German catalog action had to be renamed in this area, and no tool was left for PR 7: the ELSTER
  group never transmitted to ELSTER — the submission lives in the filing group.

  Each PR moves logic to the core, extends the catalog, deletes the tools and updates the name
  tables, the CLI parity rows, the prompts and the tests.
- **Step 2d — the remaining gaps.** Closed in slices; slice 3c closed the last seven, so
  `MAX_PARITY_GAPS` is **0**.

### The guards of an action (step 2c, PR 0)

A guard is a property of the ACTION, declared in `defineAction` / `defineCatalogAction`. No
frontend keeps a second list keyed by a tool name for a generated tool.

| Field | What it does on a generated tool |
|---|---|
| `requiresCapability` (+ `defaultEntityKind: 'privat'`) | the tax guard refuses a call whose entity (`entityId`, else the default business entity — the privat one for the zvE) lacks the capability |
| `precondition: { table, key }` | the tool's input gains the optional `expectedRowHash` (camelCase); a stale hash is a conflict and writes nothing |
| `selfQueueing` | the generic approval queue does not wrap the action (it queues its own request) |
| `approval` / `approvalReason` | the call queues for the person under `autonomous` too (unchanged field, now set on `cancel_outgoing_invoice` and the new `lock_period`) |
| `destructive` / `idempotent` | the MCP `destructiveHint` / `idempotentHint`; false unless the action says so |

The name tables (`TAX_ONLY_TOOLS`, `SELF_QUEUEING_TOOLS`, `twinsOf`, `PARTIAL_COUNTERPARTS`) are
gone after PR 7: every tier, the withheld set and the never-unattended set are action fields.

PR 0 changed:

- **new action** `lock_period` (group `filing`, `approval`, `taxFiling`), `covered` by
  the hand-written `elster_lock_period` (since `lock_period`); the tool count does not change.
- **effects → `external`** (their hand-written twin builds the presenter session or calls out):
  `mark_hint_done`, `confirm_classification`, `resolve_refund`, `save_split`, `unassign_split`,
  `assign_project`, `set_invoice_project`, `clear_invoice_project`, `mark_reminder_sent`.
- **groups moved to the hand-written tool's group**: `assign_project`, `set_project_assignment`,
  `unassign_project`, `confirm_classification`, `mark_hint_done`, `record_classification_decision`
  → `elster`; `set_invoice_project`, `clear_invoice_project` → `invoices`; `record_zve`,
  `remove_zve`, `suggest_zve`, `tax_return_plan` → `filing`. Of the generated tools only
  `suggest_zve` is visible: it left `financing` for `filing`.

### How the last gaps closed (slice 3c)

| Group | Rows | How |
|---|---|---|
| **The FinTS reads** | `fints accounts`, `fints tan-methods` | catalog reads `list_fints_accounts` / `list_fints_tan_methods` (`effects: 'read'`, `network: false`, group `transactions`). They read the data the last sync stored; with nothing stored they answer `synced: false` and say a sync has to run first. No secret is ever in the answer. |
| **The FinTS calls** | `fints balance`, `fints transactions`, `fints sync` | the action `request_bank_fetch` (`operation: balance \| transactions \| sync`), which **queues** a `bank` approval — see below. |
| **The ERiC installation** | `elster eric`, `elster setup` | catalog rows, both person-only (c): the ERiC installation decides which foreign code signs with the person's certificate. `elster eric` names `save_eric_home`, `elster setup` names `setup_eric`. The CLI command runs them; the MCP tool does not exist. |

### The bank fetch through the app

A FinTS call is interactive: the bank's TAN is answered **inside one awaited call**
(`FinTSInteraction.requestTan`) and the call cannot be resumed later. An agent can neither answer
that prompt nor wait for it in a way that survives the call — so the **desktop owns the
interaction**, and the agent only asks.

1. The agent calls `request_bank_fetch`. It writes an `assistant_approvals` row of the new kind
   `bank` (operation, account, account number, period) and wakes the desktop via the signal file.
   The bank is **not** contacted.
2. The desktop's approvals view (`views/assistant-approvals.ts`, `askBank`) shows the operation,
   the account and the period in German. The person either rejects, leaves it (it stays pending
   until the 24 h expiry), or confirms.
3. On confirm the app runs `executeBankRequest` (`core/actions/assistant/bank-request.ts`, no GTK):
   it claims the row (`pending` → `running`, once, ever — a second claim loses), makes the call
   through the registered `FinTSInteraction` (the app's TAN dialog), and completes the row as
   `executed` with the result, or `failed`.
4. The agent reads the outcome with `assistant_await_approval`. The result is the bank's answer,
   minus anything secret (`stripSecrets`), plus a note that the bank parameters were saved locally
   (balance/transactions/sync save the banking data as well).

**On the CLI** the person is at the terminal, so `request_bank_fetch` makes the call at once
(`fetchFromBank`) and the terminal asks for the PIN and the TAN. Without a terminal the bank's question is
refused, not waited for. The journal keeps what was asked, never the statements.

There is **no bare approve** for this kind: `decideApprovalRequest` refuses it from every frontend;
rejecting works everywhere. A cancelled TAN
dialog or a bank error completes the row as `failed` with a one-line, bank-safe message (the PIN
and anything `pin=…` blanked, no protocol dump). `request_bank_fetch` is a self-queueing tool
(`SELF_QUEUEING_TOOLS`), not an approval tool: the request **is** the approval.

## Writes on a copy of the books (ADR 0006, step 3)

Only the main device changes the books. On a device that joined another one, an action's **`onCopy`**
says what `executeCommand` does with a write:

| `onCopy` | On a copy |
|---|---|
| unset | Refused (`VaultError`, code `not-main`). For what needs the person, a secret, a local file, a bank or the AI provider of the main device. |
| `'here'` | Runs on this device, without a journal row: it changes nothing in the books, only this device's own settings, keys, backups or approval queue, or it writes a file for the person. |
| `'live'` | The main device runs it, and the caller gets its answer. Without a connection it is refused (`not-connected`). |
| `'offline'` | Runs on the copy at once and is sent to the main device as soon as there is a connection. Only drafts and notes: contacts, time entries, own invoice drafts. |

- `defineAction` refuses `live` and `offline` for a person-only action, one that is never unattended
  and one with a secret in its input. An approval-gated action does not travel for an assistant.
- An `offline` action runs twice, so **both runs must give the same rows**. Its `offline` rules say
  how: `newId` (where the id of a new row goes), `stamp` (write "now" and "the running entry" into the
  input), `applies` (false when this call reaches another system; it is then `live`) and `row` (the
  row whose change by somebody else is a conflict; its table must be in `HASHABLE_TABLES`).
- A change is one file in `devices/outbox/`, written by any process and sent by the running node
  (`core/vault/commands.ts`). It keeps its command id, and a known id is answered from the journal, so
  sending twice is safe. After each received state the waiting changes are applied again.
- `list_pending_changes` shows what waits or was refused; `discard_pending_change` drops it.

Below that gate the store itself is read-only on a copy (`guardStore()` at every process entry): the
ledger opens with `query_only`, and the transaction store, the manifest and the built-in DMS refuse to
write. A new writer calls `assertStoreWritable()` before it touches a shared file.

## One transaction for the change and the row (step 1b)

ADR 0006 point 5 wants the journal row in the **same transaction** as the change. The actions open
the ledger per call and commit on their own, so the journal row used to be written **after** the
action returned: a crash in between left a change without a journal row. That is fixed.

- **Every action declares its `effects`** (`ActionEffects` in the registry):
  - `local` — the action writes only the SQLite ledger or a local file. Its writes and its
    journal row commit in **one transaction**: one db, one `BEGIN`, the action inside the ledger's
    ambient scope, the journal row appended to the same db, one `COMMIT`.
  - `external` — the action can reach the network or spawn a process (Paperless, Qonto, FinTS,
    ERiC/ELSTER, mail, an LLM). The action runs **first** and the row follows, as before. A write
    transaction must not stay open across such a wait — it would block every other writer on the
    ledger for the length of the call. ADR 0006 § 14 replaces this order with two phases
    (prepare, then commit); that comes with the sync work.
  - **When in doubt: `external`.** A mislabelled `local` action holds the ledger's write lock
    across a network call; a mislabelled `external` one only loses the atomicity of the row.
- **What happens on a failure** (`local`):
  - the action **throws** → the transaction is rolled back, the change is **discarded**, and the
    `rejected` row is journalled in its **own** transaction. The error goes to the caller
    unchanged.
  - the action **reports** a failure in its answer (an MCP tool's `isError`) → the change **stays**
    (the work was done), the transaction commits, and the row is journalled as `rejected` inside
    that same transaction. Today's semantics: the work was done, the answer says it failed.
- **The classification of the MCP write tools is explicit** — every catalog action names its
  `effects` (`local` or `external`) and the command layer reads it from there. A tool that is no
  catalog action (only a test registers one) runs as `external`.
  - The line is not "where does it write" but "**can it reach the network**". A tool whose WRITE
    goes to the ledger can still be `external`, because it READS the enriched booking list — and
    that list is built from the EÜR aggregate and the document list, which are HTTP calls when
    the entity's DMS is Paperless. So the ELSTER decision actions (`mark_hint_done`,
    `confirm_classification`, `link_refund`, `save_split`, `assign_project`) are
    `external` even though they write nothing but the ledger.
  - A `local` action that writes a **file** (the ELSTER config, the manifest) is still `local` —
    no network — but its file write cannot be part of the SQLite transaction. Only the LEDGER
    writes and the journal row commit together.
- **One ledger helper.** The sixteen per-module copies of "open, migrate, run, close" are gone;
  `withLedger` (in the store package, `packages/store/src/ledger/scope.ts`) is the one helper every
  write path uses. **Inside a scope** it runs on the scope's db and does **not** close it — the
  scope's owner owns the db and the transaction. **Outside** it behaves exactly as the old copies
  did.
- **The scope is a module-level variable**, not an AsyncLocalStorage: gjsify's does not propagate
  across an `await` (gjsify/gjsify#2818), so an async action would lose the scope halfway through.
  It is safe only because **commands run one at a time** — a promise chain keeps them apart, and a
  command that fails does not jam the chain.
- **Nested transactions are savepoints.** `withTransaction` asks SQLite whether a transaction is
  open (`db.isTransaction`, which exists on `node:sqlite` and on gjsify's `@gjsify/sqlite` alike)
  and uses `SAVEPOINT`/`RELEASE`/`ROLLBACK TO` when it is. An inner failure therefore discards
  only the inner writes.

## The row-hash preconditions (step 1c)

A device reads a row, decides what to change and sends the change with the hash it saw. Between
the read and the write somebody else may have changed the same row. The precondition catches
that.

- **The hash** (`packages/store/src/commands/row-hash.ts`) is the sha256 of the row's canonical
  JSON: its columns in `PRAGMA table_info` order, with the values **as they are stored**. A row
  that does not exist hashes to `null` — which means "the row must not exist yet", not "no
  expectation".
  - `rowHash(db, table, key)` is the hash; `rowState(db, table, key)` is the hash **and** the row.
  - The key is one value for a single-column key (`contacts.id`, `contracts.id`) and an object
    for a composite key (`filings` is `(entity_id, kind, period)`).
  - **Only some tables are hashable** — `HASHABLE_TABLES` names them: `contacts`, `contracts`,
    `filings`. A precondition on any other table is **refused**, not silently let through: a
    command that asks for something the primary cannot judge must not run. Each table joins the
    list when its read tool starts exposing the hash.
- **Where the check happens** (`src/core/commands/preconditions.ts`, `checkPreconditions`):
  - a **`local`** action checks its preconditions **inside its transaction**, right after
    `BEGIN`, on the same db. The check and the write see one snapshot; no other writer can slip
    in between them.
  - an **`external`** action checks its preconditions in a **short read before it runs**: the
    action may hold a network call, and the write lock must not be held across such a wait. The
    check and the write are two moments, and a row can change between them — ADR 0006 § 14's
    two-phase (prepare, then commit) closes that window properly.
- **What a conflict does**: the transaction is rolled back — **the action never runs** — and the
  `conflict` row is journalled in its **own** transaction, like the throw path. The answer is
  `{ conflict: [{ table, key, expected, actual, row }] }`: which row changed, what the issuing
  device expected, what the row's hash is **now**, and the row itself — so the caller merges
  against what is there instead of guessing from a hash.
- **Idempotency comes first**: a replayed command id returns the **stored** answer, a conflict
  included. The conflict is journalled once, and the replay writes nothing.
- **A precondition on a table without a row hash** makes the command **`rejected`** with the
  reason, and the action never runs.
- **"Accepted with change" is deliberately not here.** When the row changed but the change can be
  merged (two devices changed different fields), the right answer is to apply the change anyway
  and record BOTH versions. That belongs to the **sync merge** of ADR 0006 § 14 — it needs the
  sync's three-way merge, not a hash compare. Until then a conflict is a conflict: the caller
  re-reads the row and sends the command again.
- **The read tools expose the hash**, computed in the store (`rowHash` on every row the store
  reads) and not in the presenter: `list_contacts`, `list_contracts`, `get_contract` and
  `list_filings` each row carries a `rowHash`.
- **The write tools take the hash** (`src/frontends/mcp/preconditions.ts`): the six tools
  `save_contact`, `remove_contact`, `save_contract`, `archive_contract`, `record_filing` and
  `remove_filing` take an optional `expectedRowHash` — the hash the caller read, `null` for
  "the row must not exist yet", and omitted for "write unconditionally". The field belongs to the
  tool's contract with the caller, not to the action's own data: it is **stripped before the
  handler sees it** and becomes the envelope's precondition.
  - A conflict comes back as an **MCP error** (`isError: true`), whose text says the row changed
    since it was read and carries the current `rowHash` and the current row as JSON — so the
    agent can re-read and try again instead of getting a success-looking answer that changed
    nothing.

## Secrets never reach the journal

An action may need a secret: the keystore PIN to sign a return, the FinTS PIN or a Qonto key to
connect an account, a Paperless token, the passphrase of the archive key, the archive identities
themselves. The action gets the value; the journal does not.
`redactSecrets` in `app/src/core/commands/execute.ts` replaces every field whose NAME ends in
`pin`, `password`, `passwort`, `passphrase`, `secret`, `token`, `apiKey`/`api_key`,
`secretKey`/`secret_key` or `identities`, at any depth, with `[redacted]` before the row is
written. The match is by name, so a new action is covered without being listed. The words live in
ONE rule (`app/src/core/commands/secret-fields.ts`), so what the journal redacts and what the
agent gate refuses cannot drift apart. The journal is in `ledger.db`, in every backup, and will be
replicated to secondaries (ADR 0006) — a secret there would leak to all of them. A replayed
command never needs the secret: replay returns the stored answer, and a new attempt is a new
command the person enters the secret for again.

## Reading the journal

`steuer list_command_journal [--limit N]` shows seq, time, origin, action and status — **never
the input**, for an agent as well. The inputs carry tax numbers, amounts and document references, and a listing that
dumps them into a terminal ends up in a screenshot. `steuer get_command_journal_entry --id <id>`
prints **one** entry with its input — the deliberate way to see it.

## `assistant_await_approval` is not a catalog action

`assistant_await_approval` stays a protocol tool of the MCP frontend (`app/src/frontends/mcp/approvals.ts`).
It waits for the person's decision and runs the stored call through the router; the desktop decides in
a dialog and the CLI through `steuer approvals`, so no other frontend has anything like it. It is
read-only, carries no tier, and the coverage table, the CLI parity table and the tier map leave it
out on purpose: it is not a missing catalog action.

## Tool names after step 2c, PR 7

`elster_lock_period` → `lock_period`, `elster_list_snapshots` → `list_filing_snapshots`,
`elster_signoff_status` → `read_signoff_status`, `elster_submit_readiness` → `check_submit_readiness`,
`elster_zve` → `read_zve`. `create_filing_snapshot`, `record_web_filing`, `revoke_signoff`,
`request_submission`, `sign_off_filing` and `submit_filing` keep their names; the last two are
`personOnly` with a reason and are never offered at any level. `request_submission` is `selfQueueing`
and `neverUnattended`: even at `full` the person sends. Inputs are camelCase now (`snapshotId`,
`keystorePath`, `recordedBy`, `includeEstimate`, `formType`).
