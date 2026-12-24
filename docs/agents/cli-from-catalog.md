# The CLI generated from the catalog (step 1d-cli)

Issue #304. Owner decision (2026-12-14): the CLI is **generated from the action catalog**, like
the MCP tools in step 2c. The German commands and their German flags go away; there are **no
aliases**. One name per action, in every frontend: `steuer list_outgoing_invoices` is the MCP tool
`list_outgoing_invoices` is the desktop's `runAction('list_outgoing_invoices', …)`.

Why: the 246 hand-written CLI leaf commands called core functions directly. None went through
`runAction`, so no CLI write landed in the command journal, every command translated its own flags (`--beleg` →
`belegId`, `--als none` → `null`), and a capability added to the catalog reached MCP and the
desktop but not the CLI until someone wrote a command for it.

## The shape

- **One command per catalog action**, named exactly like the action: `steuer <action_name>`.
- **Flags are the input fields, camelCase as in the schema** (`--entityId`, `--year`). The field's
  zod `.describe()` is the flag's help text. Scalars and enums become typed flags; an array of
  scalars is a repeatable flag; an object or an array of objects takes JSON. `--input <json>` (or
  `--input -` for stdin, `--input @file`) passes the whole input object; explicit flags win over
  it. There are no positional arguments — the catalog's fields are named, so the CLI's are too.
- **The action's zod schema validates**, nothing else. The CLI does not repeat a check.
- **Output is the action's answer as JSON** on stdout, indented. No per-command tables: a second
  presentation path is what this step removes. Errors go to stderr.
- **`null` is a value.** A field that takes `null` reads the word `null` as that value:
  `--projectId null` is "no project". Any other field takes it as text.
- **A number is read without guessing.** The decimal mark is a point; `4,4` and `232.000` are refused,
  because the one is no number and the other would silently be 232.
- **Exit codes**: `0` done, `1` the action failed, `2` the input did not validate, `3` refused (a
  capability, a precondition, the confirmation below).
- **Help**: `steuer --help` lists the actions by `group`, each with the first sentence of its
  description; `steuer <action> --help` shows the full description and every field.
- **The frontend commands that are not actions** stay, as a short fixed list: `mcp`, `web`,
  `serve`, `help`, `version`, `completion`. Everything else is an action.

## Who is calling, and what that allows

The CLI is **the person at the terminal**. So:

- **`origin: 'cli'`** on every call. Every CLI write now leaves one journal row (new: the CLI
  wrote none before). Reads leave none, as everywhere.
- **`decidedBy` comes from the origin**, not from a constant. Today the catalog falls back to
  `'mcp'` (`catalog/index.ts` `decide_contract_transaction`, `catalog/elster-actions.ts` twice)
  and the CLI hard-codes `'cli'` beside it. One helper derives it from `context.origin`.
- **No approval queue.** The queue exists so the person can decide what an agent asked for; at
  the terminal the person *is* deciding. Instead, an action with `approval: true` or
  `destructive: true` asks `y/N` on a TTY; `--yes` answers it; without a TTY and without `--yes`
  the call is refused (exit `3`).
- **`terminalOnly`** is stricter: the question is asked on a terminal, and `--yes` does not answer it.
  `decide_approval_request` has it, because an agent with a shell would otherwise approve its own requests.
  So do `save_app_settings`, `patch_user_settings`, `init_archive_key` and `rotate_archive_key`: a shell would
  otherwise raise the agent's own autonomy or replace the backup recipient. A test asks for it on every action whose input names `autonomy`, `approval`,
  `recipient` or `mcp`.
- **`personOnly` actions are offered** — they exist for exactly this caller.
- **A secret field is never a flag** (it would land in the shell history). The fields
  `secretFieldsOf()` names are read from the TTY without echo, or from stdin with `--stdin
  <field>`. They never reach the journal (see "Secrets never reach the journal").
  - An **array** secret — the archive identities — takes the **rest** of standard input, one
    entry per line, in the identity FILE's own format (the empty lines and the `#` comments are
    skipped). Such a field must therefore be the **last** one named in `--stdin`; everything before
    it is one line per field, as usual. On a terminal the identities are typed one per line and an
    empty line ends them.

## The commands without an action today

Every exempt row of the parity table is now an action. `mcp` and `web` stay frontend commands —
they are not actions and never will be.

| Today | Becomes |
|---|---|
| `approvals approve` / `approvals reject` | `decide_approval_request` — one action; it rejects, and the approval of a submission refuses with the core's own message (a submission needs a PIN, and no PIN belongs into an approval action). |
| `backup key init` | `init_archive_key` — person-only. |
| `backup key rotate` | `rotate_archive_key` — person-only. |
| `backup restore` | `restore_backup` — person-only, and **grown**: `identities` is optional now, and `identityFile` / `keyring` are new. Without any of the three the restore refuses — the keys are never invented. |
| `belege mail-passwort speichern` | `save_mailbox_password` — person-only, secret field. |
| `belege mail-passwort loeschen` | `delete_mailbox_password` — person-only. |
| `config migrate` | `config_migrate` — person-only. |
| `elster datenschutz` | `acknowledge_privacy` — person-only, and **grown**: the new `showOnly` shows the notice without recording a confirmation. |
| `elster eric` | `save_eric_home` — person-only, and **grown**: the new `showStatus` answers with the ERiC in use. |
| `elster kontoabfrage` | `query_tax_account` — **the one action with `agentOmitsSecrets`**: the tool exists, its schema drops `pin` and `keystorePath`, and the PIN comes from the store (see "The secret rule" below). |
| `elster pin` | `manage_elster_pin` — person-only, secret field. |
| `elster setup` | `setup_eric` — person-only. |
| `elster signoff sign` | `sign_off_filing` — person-only (existing). |
| `elster submit` | `submit_filing` — person-only (existing); `--check` is `check_submit_readiness`, no growth. |
| `fristen ics` | `write_deadlines_ics` — `approval: true`, so the generated command asks y/N. |
| `fristen notify` | `notify_deadlines` — the notification stays on this machine. |
| `invoices recurring ics` | `write_recurring_invoices_ics` — `approval: true`, so the generated command asks y/N. |
| `invoices recurring notify` | `notify_recurring_invoices` — the notification stays on this machine. |
| `mcp`, `web` | frontend commands, unchanged. |

Where a German command did more than its action (several files at once, a default the action
lacks), the action grew as a **superset**, as in step 2c — never a second action for one core
call. A growth is optional: without the new field the action behaves exactly as before.

## The secret rule

An action whose input names a secret (`pin`, `password`, `passphrase`, `identities`, …) is **not**
offered to an agent: the value would travel through the model provider on its way to the tool.
The words live in ONE rule (`core/commands/secret-fields.ts`), so what the journal redacts and what
the agent gate refuses cannot drift apart. The archive key's own two belong in it: the
`passphrase` protects the identity file, and the `identities` ARE the age secret keys — they open
every backup of the person's books.

`agentOmitsSecrets: true` is the one way out, and it is the action's own — no other action gets it
for free. The tool then EXISTS, and its input schema **drops** every secret field (plus the
fields `agentOmittedFields` names). The agent cannot pass a secret, and the action takes it from a
store the person filled:

- `query_tax_account` drops `pin` (the secret) and `keystorePath` (the person's own certificate —
  an agent that named one would point the query at a certificate it picked). The PIN comes from
  `ELSTER_PIN` or the OS keyring; when no store holds one the action **refuses** with the way to
  store one (`manage_elster_pin`) and never prompts — a tool call has no terminal.
- The CLI keeps the PIN as before: hidden at the terminal or over `--stdin <field>`, never a flag.

`personOnly` is not exempt by this: an action that is person-only stays out of the agent's reach,
secret or not.

## The cut

Like step 2c, one PR per area, each green on its own:

1. **The generator.** Commands from the catalog, flags from the schemas, `--input`, the exit
   codes, `origin: 'cli'`, `decidedBy` from the origin, the confirmation, the secret prompt. The
   generated commands are registered **beside** the German ones for the length of the series (as
   the generated MCP tools were in 2c), so every consumer can switch before its old command goes.
   A ratchet in `dev/check-cli-commands.js` counts the hand-written leaf commands (246) and only
   lets the number fall.
2. **The exempt rows** become actions (table above), so the generator covers them.
3. **One PR per area** deletes the German commands of that area and switches every consumer in
   the repo (`app/dev/*.sh`, `docs/app/`, READMEs, AGENTS.md). Gone so far: `approvals`,
   `backup`, `belege`, `bmf-kurse`, `buchungen`, `camt-export`, `check-apis`, `commands`, `config`, `contacts`,
   `contracts`, `demo`, `filing`, `finanzierung`, `fints`, `fristen`, `frei-verfuegbar`, `hinweise`, `invoices`,
   `laufende-kosten`, `ledger`, `paperless`, `projects`, `qonto`, `qonto-export`, `reconcile`, `sync`, `time`, `transactions`, `umsatz-aufstellung`, `zve`.
4. **The tear-down**: the hand-written command modules, `parity.ts` (the CLI *is* the catalog
   then), the ratchet.

## Consumers outside this repo

Scheduled jobs (systemd units, cron), MCP client configurations and scripts call the CLI by its
command names. Because the generated commands arrive in PR 1 and the German ones leave only in a
later PR, every outside consumer can switch in between. `steuer mcp` and `steuer web` keep their
names.

## What PR 1 showed

- A field named `input`, `stdin` or `yes` (`add_project` has `input`) clashes with the command's own
  flag. The command's flag wins; such a field is given inside `--input '{"input": …}'`.
- yargs reads a lone `-` as a positional, so `--input -` is handled in the runner.
- Exit `2` comes from validating with the action's zod schema before `runAction`, so a typo costs no
  confirmation, no PIN and no journal row. Required secrets are replaced by a placeholder for that
  early pass only.
- An enum flag lists its values in the help; yargs does not check them (zod does).
- The behavioural bytes check (`binaryFieldsOf`) also names an object whose keys are all optional,
  because such an object accepts a `Uint8Array`. The CLI ignores it for object fields; the MCP
  layer's `toolShape` has the same quirk and is left for its own fix.
