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

The **CLI, the desktop and the web** do not write through it yet (step 1d) — `steuer commands`
already *reads* the journal.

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

## Reading the journal

`steuer commands list [--limit N] [--json]` shows seq, time, origin, action and status — **never
the input**. The inputs carry tax numbers, amounts and document references, and a listing that
dumps them into a terminal ends up in a screenshot. `steuer commands show <id>` prints **one**
entry with its input — the deliberate way to see it.
