# The command layer — every write is a command

The rule that stays in ADR 0006: **every write is a command**. This is the developer view of how
that is put together today, and what is still open.

- **An action is a named, versioned write.** `src/core/commands/registry.ts` holds them:
  `defineAction({ name, schemaVersion, input, primaryOnly?, run })` — the name is the command's
  `action`, `schemaVersion` is the version of the input schema (bumped when the input changes
  meaning), `input` is a **zod object** and `run` does the work. `registerAction` refuses a second
  action under one name: two places that mean different things by one command name is a bug.
- **The envelope says WHAT happened, not HOW it travelled** (`src/core/commands/envelope.ts`):
  the command id (a **UUIDv7** — the repo has no helper for it, so `uuidv7()` in that file is the
  one place that knows the layout), the issuing device, the epoch, the action, the schema version,
  the input, the origin and the creation time. `preconditions` (row hashes) are in the shape from
  the start but are **not checked yet** — that is step 1c.
- **Running a command** (`src/core/commands/execute.ts`, `executeCommand(envelope, deps)`) does
  four things, in this order: **idempotency** (a command id already in the journal is answered
  from the journal and nothing runs — a resent outbox must not book the same edit twice),
  **validation** (an input that does not fit the schema is *rejected* and the action never runs),
  **the action runs**, and **the journal row** (`accepted` with the answer, `rejected` with the
  reason). A throwing action is journalled as `rejected` and the error goes to the caller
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

## The known gap (step 1b)

ADR 0006 point 5 wants the journal row in the **same transaction** as the change. The actions open
the ledger per call and commit on their own, so the journal row is written **after** the action
returned: a crash in between leaves a change without a journal row. Step 1b fixes that by handing
the actions a db handle, so change and journal commit together.

## Reading the journal

`steuer commands list [--limit N] [--json]` shows seq, time, origin, action and status — **never
the input**. The inputs carry tax numbers, amounts and document references, and a listing that
dumps them into a terminal ends up in a screenshot. `steuer commands show <id>` prints **one**
entry with its input — the deliberate way to see it.
