# 8. The assistant works autonomously and asks for approval where it matters

- Status: **Accepted**
- Date: 2026-12-10
- Deciders: Pascal Garber
- Supersedes in part: [ADR 0005](0005-assistant-writes-in-two-tiers.md) (the tier split)
- Related: [KI-Assistent und MCP](../app/ki-und-mcp.md), [backup](../app/backup.md)

## Context

ADR 0005 gave the assistant two tiers: tier B writes ran after one confirmation, tier A tools were
confirmed by the app on every call. The aim behind this record is larger: the assistant should be
able to do a whole tax return on its own. Asking before each write defeats that. At the same time
it must never transmit to ELSTER itself — the person reads a summary and confirms once.

The MCP server is the authority. The agent behind the pane (opencode) may never send an ACP
permission request, so a rule that only the pane enforces is no rule.

## Decision

**Autonomy level.** The setting `assistant.autonomy` has three values, passed to the MCP child as
`STEUER_ASSISTANT_AUTONOMY`: `autonomous` (default), `confirm-writes`, `read-only`. `read-only`
behaves like `STEUER_MCP_READONLY`. `mcp.groups` still restricts by area. An unknown value means
`read-only`.

**Interaction with `mcp.allowWrite`.** `allowWrite` (default off) governs external clients the
person configured by hand. The assistant pane's own server is not one of them: under the assistant
marker the autonomy level decides whether writes are registered at all, `allowWrite` is ignored,
and `STEUER_MCP_READONLY` still wins. A server without the marker obeys `allowWrite` as before.

**Three tiers** (`write-tiers.ts`, enforced by `check:assistant-tiers`):

| Tier | Tools | Behaviour |
|---|---|---|
| autonomous | every other write, deletions and `revoke_signoff` included | runs, guarded by the session backup and the change log |
| approval | `lock_period`, `request_submission`, and the catalog actions that carry the flag themselves (`cancel_outgoing_invoice`, `finalize_outgoing_invoice`, `finalize_qonto_invoice`, `send_qonto_invoice`, …) | queued; runs only after the person approves |
| withheld | `submit_filing`, `sign_off_filing` | never listed to the assistant; the app does them |

Under `confirm-writes` every write tool goes through approval.

**Approval queue.** Table `assistant_approvals` in the ledger (schema 28): id, time, session, kind
(`generic` | `submission`), tool, args, summary, status (`pending`, `approved`, `rejected`,
`expired`, `running`, `executed`, `failed`), decision time, result. A call needing approval returns
at once with the id. The read tool `assistant_await_approval(id, timeout_s ≤ 600)` polls; on
`approved` it executes the stored call once through the original handler and the write guard, and
returns the result, or `rejected` / `expired`. Requests expire after 24 hours. The MCP child
touches `assistant-approvals.signal` in the data directory; the desktop watches it with a
`Gio.FileMonitor`.

**Submission.** `request_submission` (entity, form, year, period, mode `test|live`) runs the
readiness checks first and refuses with the blockers, otherwise stores a structured summary. It
is not approved generically: the desktop dialog shows the
summary, asks the keystore PIN itself, signs the return off for a live send and sends. The PIN
exists only in that call — never in the MCP child, the queue, a log or the agent — and the
queue refuses a bare approve of a submission. The send is checked against the snapshot the person
read; if the data changed, nothing is sent.

**Surfaces.** Desktop: toast "The assistant asks for approval" and a dialog. CLI:
`steuer list_approval_requests`, `get_approval_request` and `decide_approval_request`. The last one is
`terminalOnly`: it refuses without a TTY and `--yes` does not answer it, so an agent's own shell tool cannot approve what it asked for.

## Consequences

- The assistant can finish a return up to the point of transmission without interruption; the one
  irreversible step stays with the person and their PIN.
- Autonomous deletions rely on the session backup and the change log for recovery.
- Two processes touch the queue; transitions are conditional updates so a request cannot be
  decided or executed twice.
- Pane-side `hostTools`/`confirmTool` stay as a second line for the withheld tools.
- The queue binds the MCP tools only. An agent that also has an unrestricted shell in the same
  user account could still reach the ledger another way; whether the bundled agent gets a shell
  is the agent configuration's question, not this ADR's.

## Addendum 2026-12-14: a fourth level, `full`

`assistant.autonomy` gains `full` (label "Never ask"; German "Ohne Rückfrage"). The owner wants an
assistant that never interrupts and still never transmits to ELSTER. The default stays
`autonomous`, no migration touches an existing setting, and an unknown value is still rejected
(`read-only` in the child).

At `full` a write in the approval tier runs directly, journaled and backed up like any autonomous
write: `finalize_outgoing_invoice`, `cancel_outgoing_invoice`, `cancel_qonto_invoice`, `finalize_qonto_invoice`,
`send_qonto_invoice`, `merge_duplicate_invoices`, `delete_receipt`, `lock_period`,
`send_recurring_invoice_email`.

What stays with the person at EVERY level, `full` included:

1. **The ELSTER submission.** `request_submission` still queues its `submission` approval (the
   agent never transmits, #299). It carries the action field `neverUnattended`
   (`NEVER_UNATTENDED` is gone, step 2c PR 7). `submit_filing` and `sign_off_filing` stay withheld.
2. **Person-only actions** (`personOnly`): secrets, the keystore PIN, ERiC setup and the autonomy
   setting itself. They are never generated as tools, so the agent cannot raise its own level.
3. **Self-queueing actions** (`selfQueueing`, e.g. `request_bank_fetch`): they keep queueing their
   `bank` request; the bank's TAN is the person's anyway.

The exceptions are facts of the tool or the action, not name checks in the decision.
`needsApproval` (`core/actions/assistant/autonomy.ts`) returns `false` for a self-queueing tool,
then `isNeverUnattended(tool)` at `full`. The second function named `needsApproval`
(`core/commands/catalog/risks.ts`) only reads the action's `approval` flag for the tier derivation
and decides nothing by level. Every agent path ends in the MCP child: generated and hand-written
tools through `routeWritesThroughApprovals`, the built-in assistant through lotsman's launch
(`STEUER_ASSISTANT_AUTONOMY`), and `assistant_await_approval` only executes what was queued.

## Addendum 2026-12-14 (issue #304, step 2c, PR 7)

The tiers are action fields now, not name lists. `APPROVAL_TOOLS`, `AUTONOMOUS_TOOLS`,
`WITHHELD_TOOLS`, `SELF_QUEUEING_TOOLS`, `NEVER_UNATTENDED` and `HOST_CONFIRMED_TOOLS` are gone from
`write-tiers.ts`. A write is approval when its action says `approval`, never offered when it is
`personOnly` or carries a secret field (`submit_filing`, `sign_off_filing` included), self-queueing
with `selfQueueing`, never unattended with `neverUnattended`; everything else is autonomous. Every
tool is a catalog action; `assistant_await_approval` stays a protocol tool of the MCP frontend. The
tier of every tool at every level is pinned in `tests/unit/assistant/tier-map.test.ts`, and
`check:assistant-tiers` pins the approval set and the never-offered set. No tier changed.

## Addendum 2026-12-26: who asks under `confirm-writes`

The chat can ask by itself since Lotsman 0.9, and two questions for one change are one too many. Under
`confirm-writes` the pane asks before each autonomous write, in the app's words for the tool. It starts the MCP
server with `STEUER_ASSISTANT_ASKS_IN_CHAT=1`, and the server then does not queue those writes again. Backup and
change log stay.

Nothing else moves. The approval tier and `request_submission` wait in the app's queue as before, withheld tools are
never offered, and at `autonomous` and `full` the chat asks nothing. A server started without the variable, such as
the one of an external client, queues as before. The agent cannot set it: lotsman's relay starts the server, not the
agent.

## Addendum 2026-12-26: a chat starts with few tools

All tools together are 277 KB in every request to the model. The assistant's server therefore lists the everyday
tools for what the person has set up, and `open_tools`, which names the others by area and switches them on.
`open_tools` calls nothing and takes no arguments for another tool: each tool is still called by its own name, so
gate, tiers, approvals and change log see what they saw before. What is withheld, switched off or not allowed at the
level is never registered, so it cannot be switched on either. No tier changed. `open_tools` is, like
`assistant_await_approval`, a protocol tool of the MCP frontend and no catalog action.
