# 6. Sync between instances: one primary, any number of secondaries

- Status: **Proposed** (the direction was decided by the owner on 2026-12-10; the protocol details
  below await review). All steps are **planned, not implemented**.
- Date: 2026-12-10
- Deciders: Pascal Garber
- Related: [research note](../research/sync-encryption-assistant.md),
  [ADR 0005](0005-assistant-writes-in-two-tiers.md), [ADR 0007](0007-encryption-at-rest-backups-first.md)

## Context

The app should run on a desktop, a phone and, headless, on a server or NAS, with the same
software. The devices should reconcile when they see each other, find the best path on their own
(local network first), and work **without Internet and without any server of ours**. Online storage
and Internet transport are optional extras.

The ledger is a relational application database (about 35 tables), not a cache. It has gap-free
invoice numbers, locked periods and three `AUTOINCREMENT` tables. Merging two writers in a way
that stays correct for these rules needs one authority. No transport reaches every network, so a
design that depends on a direct peer connection fails for some people.

## Decision

1. **One instance is the primary of a vault.** It is the only writer of authoritative data and the
   arbiter of conflicts. All others are **secondaries**.
2. **The person chooses the primary.** The default is the first instance set up. The role can move
   (promotion). A headless instance and an instance with a UI can both hold it.
3. **Secondaries edit offline** into an outbox of commands. On contact the primary runs each
   command through the same rules as a local edit and answers *accepted*, *accepted with change* or
   *rejected with a reason*. Rejected commands are shown to the person, never dropped.
4. **The primary ships its state** as an encrypted snapshot (the `VACUUM INTO` copy the backup
   already makes) plus documents by content hash. The secondary replaces its copy and replays its
   still-pending commands on top. Deltas are a later optimisation.
5. **An epoch number** is carried by every command and snapshot. Promotion increases it; instances
   reject traffic from an older epoch. The app says what a promotion loses before the person
   confirms.
6. **The topology is a star.** Secondaries talk to the primary. Role and network direction are
   independent: whoever can listen listens, either side may dial, the channel is the same.
7. **Transport layers**, all carrying the same encrypted protocol and tried by availability:
   the local network (beacon or the address in the pairing QR code), a direct address of the
   primary (port forward, reverse proxy or VPN), a storage mailbox (a folder, WebDAV, then
   S3-compatible), and WebRTC. The app works fully offline and syncs in the local network without
   Internet.
8. **Pairing** uses a QR code carrying a random secret and the device public keys. No certificate
   authority; each device pins the keys of the devices it paired with.
9. **Actions that need credentials or the network** (bank sync, mail sending, DMS upload, ELSTER
   submission) run on the primary only.

## Order of work

1. **Command layer** (its own change, useful without sync): a registry of write actions with
   serializable input schemas, derived from the zod schemas the MCP tools already carry, a
   client-generated command id and the epoch. MCP, CLI and UI call the registry. Writers that
   bypass the actions today (store package, built-in DMS provider, manifest, settings, CLI
   exporters) move behind it.
2. **Roles, pairing and the local-network channel**, snapshot shipping, outbox, epoch, promotion.
3. **Headless mode** (`serve`) and the direct address of the primary.
4. **Storage mailbox**: folder, WebDAV, S3-compatible.
5. **WebRTC** as a further layer.

Each step lists the gjsify work it needs; that work is done at the core, in gjsify, with tests.

## Consequences

- Invoice numbers, period locks and the `AUTOINCREMENT` tables stay where the authority is. They
  need no schema change. A number is assigned when the primary accepts an invoice, so a secondary
  cannot issue a numbered invoice offline. Reserved number ranges per device remain an option.
- Two secondaries cannot sync with each other directly.
- If the primary is lost, a secondary is promoted and loses what the old primary had not shipped.
- A secondary is useful offline but its edits are provisional until accepted. The UI must show
  *pending* and *rejected* clearly.
- The assistant writes on a secondary like any other edit; ADR 0005's backup and period rules
  apply on the primary.
- The mobile and touch UI for this (Priel widgets, pairing with the camera) is deliberately later
  and tracked separately.
