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

The **desktop** does (step 1d-desktop) — see the next section. The **CLI** (step 1d-cli) and the
**MCP tool names** (step 1d-mcp-names) follow; the **web** has not started. `steuer commands`
already *reads* the journal.

## The catalog and `runAction` (step 1d-desktop)

The catalog (`src/core/commands/catalog/`) is the **frontend-independent** half of the layer: one
named, versioned entry per core write, so every frontend writes through the **same** names.

- **A catalog entry** is a `defineAction({ name, description, schemaVersion, input, effects, run })`
  in `catalog/index.ts`. The name is **canonical snake_case**, derived from the core function it
  wraps (`updateEntity` → `update_entity`). `schemaVersion` is `1`. `input` is a **zod object** whose
  fields are **named** (never positional) and **camelCase**. `effects` is `local` or `external`, by
  the same rule as `TOOL_EFFECTS`: `external` when the action can reach the network, a remote DMS, an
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
   dialog, and only then does the write happen.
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

The table has **111 entries** — one per catalog action (99 writes and 12 reads), and a test fails if
an action is missing from it or an entry points at nothing. The current split:

- **28 `covered`** — `mail_fetch` → `belege_mail_abrufen`, `save_contact` → `save_contact`,
  `cancel_outgoing_invoice` → `invoices_cancel`, … (the tool names live in the table).
- **68 `generated`** — the rest, including the read actions.
- **15 `exempt`** — `sign_off_filing`, `submit_filing`, `save_entity_dms`, `connect_qonto`,
  `connect_fints`, `save_app_settings`, `patch_user_settings`, `decide_approval_request`,
  `acknowledge_privacy`, `save_entity_invoicing`, `save_eric_home`, `save_keystore_path`,
  `apply_entity_setup`, `patch_entity_section`, `restore_backup` (the reasons are in the table).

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
- **A twin of an approval-gated or withheld tool.** `twinsOf(action)` compares the action's name
  against the gated and withheld tools (`elster_lock_period`, `invoices_cancel`,
  `request_submission`, `submit_filing`, `sign_off_filing`). A twin is an action whose name **is**
  the tool's name, or whose **verb** is the tool's verb — the catalog names a write after the verb
  (`cancel_outgoing_invoice`), the MCP tools after the object (`invoices_cancel`). A twin would be
  a **second door** to the same write: the person approves `invoices_cancel`, and the agent takes
  `cancel_outgoing_invoice` instead. A twin is therefore **never generated** — it is `covered` or
  `exempt`.
  - `cancel_outgoing_invoice` → `invoices_cancel` (covered), `submit_filing` (exempt),
    `sign_off_filing` (exempt).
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
| `save_eric_home` | (c) | sets the folder the ERiC runtime is loaded from. |
| `save_keystore_path` | (c) | sets the path of the ELSTER certificate — the key pair the return is signed with. |
| `apply_entity_setup` | (c) | writes a new entity with its accounts and sections — a new workspace where the data goes. |
| `patch_entity_section` | (c) | patches the raw `elster`/`est` section — it can hold the endpoints and the keys of the filing. |
| `sign_off_filing` | (d) | the sign-off is the person's declaration. |
| `submit_filing` | (d) | the submission is the person's. |
| `restore_backup` | (c) | restores an archive over the **whole** data directory — where the data comes from and what it replaces is the person's call. |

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
- **The effects** come from the **catalog**, not from `TOOL_EFFECTS`: a generated tool is not in
  the table, and the table would only be a second truth.
- **The annotations**: `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false`,
  `openWorldHint: <effects === 'external'>`.
- **The journal**: the generated tools are registered **after** the hand-written ones, so the
  approval router, the write guard and the command layer all wrap them. The command layer's action
  is derived **from** the catalog action (same name, same description, same schema version, same
  effects), so a call leaves **exactly one** journal row, under the **catalog's** name, with the
  origin `mcp` (or `assistant`).
- **The autonomy** works like for every other write: under `read-only` the server exposes no write
  tool at all, under `confirm-writes` the call is queued and the person approves it. A generated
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

**A read tool on the MCP server.** A generated read tool gets `readOnlyHint: true` and
`openWorldHint: true`, so the write guard and the approval router leave it alone. It gets **no write
tier** (`catalogToolTier` returns `null` for a read) — under `confirm-writes` a tiered write would
put a plain question to the person, and a read must never ask the person for permission to look.

**The scope caveat.** A read that runs *inside* a local write sees that write's uncommitted data,
because the write's transaction is still open. A read that runs on its own sees the committed
state. That is deliberate: the write's own report should show what the write just changed.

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
  account, with the password from the keyring. The caller names only the **schedule** — never the
  recipient, never a body. Because a mail leaves the app, the action is `approval`-gated.
- **`create_backup`** runs the **configured** backup: the configured directory and the configured
  recipient, both from the settings. The caller chooses neither, so an agent cannot send a copy of
  the data to an address of its choosing. It is `external`, because it writes outside the data
  directory (and spawns the encryption when a recipient is set).
- **`restore_backup`** is **person-only** (criterion c): it replaces the **whole** data directory
  with an archive, so where the data comes from and what it overwrites is the person's call. The
  parity row is therefore an exemption (`person-only: restore_backup - …`), not a mapping.

### The CLI parity table (step 2b)

`app/src/frontends/cli/parity.ts` holds the **CLI↔MCP parity table**: for every **CLI leaf
command** — the way a person types it (`elster est report`) — it says what the MCP server offers.
The table sits **next to the CLI it describes**, because it is a statement about the CLI's own
surface.

Every row is one of four kinds:

| Row | What it means |
|---|---|
| `{ catalog: '<action>' }` | the catalog action exists, and the MCP server exposes its generated tool. |
| `{ tool: '<tool>' }` | a hand-written MCP tool already does this. |
| `{ exempt: '<category>: <reason>' }` | deliberately not exposed. The category is one of `secret`, `interactive`, `person-only`, `local-file`. |
| `{ gap: '<one line>' }` | nothing on the MCP side yet — the gap this slice is closing down. |

A `catalog` or a `tool` row may carry **`writes: true`**: the CLI command **changes** something.
A row without the flag is a command that only reads. The flag is what makes the table honest about
the one mistake that matters — a command that writes must not point at a **read-only** tool.
`zve record` once pointed at `elster_zve`, a tool that only reads the zvE, so an agent could
"record" a value and nothing happened. The write check below makes that mistake fail the build.

The table has **246 rows** — one per CLI leaf command. The current split:

- **42 `catalog`** — the command writes through a catalog action.
- **85 `tool`** — a hand-written tool already covers it.
- **13 `exempt`** — 5 `secret`, 5 `person-only`, 3 `local-file`.
- **106 `gap`** — the rest.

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
(`dms_plan_fints_statements`), because the agent triggers the call and the **person** approves the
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

**The ratchet.** `MAX_PARITY_GAPS` is the number of `gap` rows at the end of this slice: **106**. A
later slice may **lower** it, never raise it. The test fails if the gap count rises above it — so
a new CLI command without an MCP counterpart is caught the moment it is added, and the number only
ever goes down. The one move that raises it is a gap that was **hidden** behind a wrong row: the
write check below finds those.

**The test** (`app/tests/unit/frontends/cli-parity.test.ts`) makes the table trustworthy:

- **(a)** the table's keys are **exactly** the leaf commands of the real CLI tree — a command
  added, renamed or removed shows up as a missing or unknown row;
- **(b)** every `catalog` and `tool` target really exists **and** is exposed on the **real** MCP
  server (the list comes from the real registration code, not from a constant);
- **(c)** every `exempt: person-only` row names a catalog action that carries `personOnly`;
- **(d)** the gap count never rises above `MAX_PARITY_GAPS`;
- **(e)** the **write check**: a row with `writes: true` never names a read-only target (a catalog
  action with `effects: 'read'`, a tool with `readOnlyHint: true`), and a read-only target is never
  reached by a row that claims to write. The target's own annotation decides — not a second list.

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
   `{ exempt: '<category>: <reason>' }` with one of the four categories — and write **why**, in the
   row. Before you exempt anything, ask the question from above: *could an agent do this somehow?*
   If the data or the effect would be useful to an agent, it is a `gap`, not an exemption.
4. Run the test. If the new command adds a `gap`, `MAX_PARITY_GAPS` fails — that is the ratchet
   doing its job: either close the gap (add the catalog action and the tool) or state the gap
   explicitly **and** raise the number in the same commit, with the reason in the commit message.
   If the write check fails, the row points at a **reader** for a command that writes: either name
   the tool that really writes, or make the row a gap.

### The tool counts

- **Before**: 108 hand-written MCP tools.
- **After**: 108 hand-written + **74 generated** = **182** tools. The catalog's 28 covered actions
  are counted once (as their hand-written tool), and the 15 exempt ones are not exposed at all.

The generated tools appear in the settings UI under the group **„Katalog"** — without a switch,
because the catalog is the one list every frontend writes through and it is not configurable. The
table that says which action is in which state is `app/src/frontends/mcp/catalog-tools.ts`.

The catalog holds **111 actions** now: **99 writes** (71 `local`, 28 `external`) and **12 reads**.
The coverage table has **111 entries** — 28 `covered`, 68 `generated`, 15 `exempt`.

### Still open

- **Step 2c — the rename and the aliases.** The hand-written MCP tools keep their old names
  (`invoices_cancel`, `save_contact`, …); the catalog's names are canonical. Step 2c renames the
  tools onto the canonical names and leaves an **alias** for the old name, so an agent that learned
  the old name keeps working.
- **Step 2d — the remaining gaps.** The parity table's **106 `gap` rows** are the CLI commands that
  have no MCP counterpart yet. Step 2d closes them, category by category (the recurring invoices,
  the document rules, the intake commands that write into the ESt's year rows), and **lowers**
  `MAX_PARITY_GAPS` with every slice that does.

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
- **The classification of the MCP write tools is explicit** — `TOOL_EFFECTS` in
  `src/frontends/mcp/command-layer.ts` names **every** write tool `local` or `external`. A tool
  that is not in the table runs as `external` and says so once on stderr; a test asserts the table
  is complete, so a new write tool cannot slip through unnoticed.
  - The line is not "where does it write" but "**can it reach the network**". A tool whose WRITE
    goes to the ledger can still be `external`, because it READS the enriched booking list — and
    that list is built from the EÜR aggregate and the document list, which are HTTP calls when
    the entity's DMS is Paperless. So the ELSTER decision tools (`hinweise_ok`,
    `buchung_bestaetigen`, `erstattung_entscheiden`, `buchung_aufteilen`, `projekt_zuordnen`) are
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
  reads) and not in the presenter: `list_contacts`, `contracts_list`, `contracts_get` and
  `list_filings` each row carries a `rowHash`.
- **The write tools take the hash** (`src/frontends/mcp/preconditions.ts`): the six tools
  `save_contact`, `remove_contact`, `contracts_save`, `contracts_archive`, `record_filing` and
  `remove_filing` take an optional `expected_row_hash` — the hash the caller read, `null` for
  "the row must not exist yet", and omitted for "write unconditionally". The field belongs to the
  tool's contract with the caller, not to the action's own data: it is **stripped before the
  handler sees it** and becomes the envelope's precondition.
  - A conflict comes back as an **MCP error** (`isError: true`), whose text says the row changed
    since it was read and carries the current `rowHash` and the current row as JSON — so the
    agent can re-read and try again instead of getting a success-looking answer that changed
    nothing.

## Secrets never reach the journal

An action may need a secret: the keystore PIN to sign a return, the FinTS PIN or a Qonto key to
connect an account, a Paperless token. The action gets the value; the journal does not.
`redactSecrets` in `app/src/core/commands/execute.ts` replaces every field whose NAME ends in
`pin`, `password`, `secret`, `token`, `apiKey`/`api_key` or `secretKey`/`secret_key`, at any
depth, with `[redacted]` before the row is written. The match is by name, so a new action is
covered without being listed. The journal is in `ledger.db`, in every backup, and will be
replicated to secondaries (ADR 0006) — a secret there would leak to all of them. A replayed
command never needs the secret: replay returns the stored answer, and a new attempt is a new
command the person enters the secret for again.

## Reading the journal

`steuer commands list [--limit N] [--json]` shows seq, time, origin, action and status — **never
the input**. The inputs carry tax numbers, amounts and document references, and a listing that
dumps them into a terminal ends up in a screenshot. `steuer commands show <id>` prints **one**
entry with its input — the deliberate way to see it.
