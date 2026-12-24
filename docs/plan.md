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
| 3b | Writes from a copy | done |
| 3c | The desktop app: the same instance in the background, a devices page | next |
| 3d | Pair another device while `steuer serve` runs | with 3c |

**3c in detail**

- The app starts the same `startInstance` as `steuer serve`, unless one already runs for these books.
- A page for the devices: pair (QR code), rename, revoke, join, take over, the state of the copy, what
  waits and what was refused, with *discard*.
- The open views reload after a received state and after a change of another device.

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
