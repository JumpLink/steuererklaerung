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
| approval | `elster_lock_period`, `request_submission`, and the catalog actions that carry the flag themselves (`cancel_outgoing_invoice`, `finalize_outgoing_invoice`, `finalize_qonto_invoice`, `send_qonto_invoice`, …) | queued; runs only after the person approves |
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
is not approved generically: the desktop dialog (or `steuer approvals approve`, TTY only) shows the
summary, asks the keystore PIN itself, signs the return off for a live send and sends. The PIN
exists only in that call — never in the MCP child, the queue, a log or the agent — and the
queue refuses a bare approve of a submission. The send is checked against the snapshot the person
read; if the data changed, nothing is sent.

**Surfaces.** Desktop: toast "The assistant asks for approval" and a dialog. CLI:
`steuer approvals list | show | approve | reject`. `approve` refuses without a TTY for every
request, not only submissions, so an agent's own shell tool cannot approve what it asked for.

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
