# Implementation plan

What gets built next, in this order. Decided by the owner on 2026-12-24: sync between instances
first, with exactly one main device. The model and its reasons are in
[ADR 0006](adr/0006-primary-and-secondary-instances.md); this file only holds the steps, so a
finished step is removed here once its pull request is merged.

One step is one pull request with its tests, its docs and the German catalogue where the UI changes.

## 1. Sync between instances (#293)

| Step | Content | State |
|---|---|---|
| 3a | Roles, `join_device` (backup first), states from the main device or a server, `become_main_device`, a read-only store on a copy | done |
| 3b | Writes from a copy | next |
| 3c | The desktop app: the same instance in the background, a devices page | after 3b |
| 3d | Pair another device while `steuer serve` runs | with 3c |

**3b in detail**

- An action says with `onCopy` what it does on a copy: `here` (this device's own), `live` (sent to the
  main device while one is reachable) or `offline` (may also be queued). Unset stays refused. `live`
  and `offline` are never allowed for an action with a secret, a sign-off or a path on this device.
- `offline` covers drafts and notes only: outgoing invoice drafts of the built-in back-end, contacts,
  time entries. Nothing that gives a number, sends, books, locks or submits.
- Every command goes through an outbox file per command beside the device state, so the app, the CLI
  and the MCP server behave alike and only the running node talks to the network.
- The main device runs a received command with `executeCommand`. It refuses person-only and
  approval-gated actions that an assistant issued on another device.
- A queued command is applied to the copy as *pending* and applied again after each state. It leaves
  the outbox when the journal of a received state names it; a conflict or a refusal stays visible
  until the person dismisses it. A command that builds on a refused one is held back.
- A server queues for its clients while the main device is off.
- What a former main device changed after its last state is offered to the new one as commands.

**Later:** states as deltas, less data on a phone, a storage mailbox (folder, WebDAV, S3), WebRTC.

## 2. Qonto and the invoices overview

| Issue | Content |
|---|---|
| #329 | Capabilities say what works (`createDraft`); send date and recipient, if the API has them |
| #327 | Mark paid and link the credit; where the API lacks it, the capability says why |
| #328 | Cancel a finalized invoice (Stornorechnung) |
| #330 | One view per entity: sent, next due, still to bill, open and paid |

## 3. One command surface

- Remove the German CLI commands area by area in favour of the generated ones, and lower the ratchet
  in the same pull request. The last one removes `parity.ts`.
- `entityId` everywhere (`create_filing_snapshot`, `sign_off_filing`, `submit_filing` still say
  `entity`); `connect_qonto` becomes person-only like the other connections.
- Step 1e of ADR 0006: the DMS provider, the manifest and the settings write behind the command layer.

## 4. Backlog

#295 (a host-installed Claude Code from the Flatpak), #160, #159, #158 (tax office queries, objections,
receipts through ERiC), #63 to #66 (ELSTER mailbox and data retrieval), #55 (ARM), #60 and #61
(edition badges), #92, #161.
