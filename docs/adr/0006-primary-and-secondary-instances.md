# 6. Sync between instances: one main device, servers and clients

- Status: **Accepted** (roles decided by the owner on 2026-12-10 and 2026-12-24). Built: steps 1 to 5
  and the shared folder of step 6. The rest is planned; the order is
  in the [plan](../plan.md).
- Date: 2026-12-10
- Deciders: Pascal Garber
- Related: [research note](../research/sync-encryption-assistant.md),
  [ADR 0005](0005-assistant-writes-in-two-tiers.md), [ADR 0007](0007-encryption-at-rest-backups-first.md)

## Context

The app should run on a desktop, a phone and, headless, on a server or NAS, with the same
software. The devices reconcile when they see each other, find the best path on their own (local
network first), and work **without Internet and without any server of ours**. Online storage and
Internet transport are optional.

The ledger is a relational application database (about 35 tables), not a cache. It has gap-free
invoice numbers, locked periods and three `AUTOINCREMENT` tables. Merging two writers correctly
for these rules needs one authority. No transport reaches every network, so the design must not
depend on a direct peer connection.

When this was decided there was no command layer: `app/src/core/actions` held named functions,
frontends called them directly, and some writers bypassed them (research note, "Prerequisite"). The
transaction store was NDJSON rewritten whole without a lock (step 1e gave it one).

## Decision

### Roles (decided by the owner)

1. **Exactly one device is the main device**: the only one that changes the books and the arbiter of
   conflicts. It is fully functional without any other device. This record also calls it the
   **primary**, and every other device a **secondary**.
2. **Every other device is a client or a server.** A **client** is a device to work with; it holds a
   copy and needs a main device or a server to stay current. A **server** is always on; it holds a
   full copy, keeps older states through the app's own backups, and passes the books on, so clients
   stay current while the main device is off.
3. **The person chooses the main device**, and it can change. A headless instance and an instance
   with a window run the same code, so any of them can hold any role. An instance that never joined
   another is the main device of its own books: with one device nothing changes.
The app works offline and syncs in the local network without Internet. A client may create drafts
offline (invoice drafts, contacts, time entries) and scan receipts, which wait there until the main
device files them; invoice numbers, submissions, locks and payments need the main device. There are
no number ranges per device.

Considered and turned down: several main devices at once. Two writers would need number ranges per
device and a merge of locked periods, for a case one person rarely has.

### Commands and the journal (proposal)

4. **Every write is a command**, on every instance, including the primary's own writes. A command
   is an envelope: `id` (UUIDv7, made by the issuing device), `device`, `epoch`, `base_seq` (the
   primary's journal position the device had seen), `schema` (the action's input schema version),
   `action`, `input`, `preconditions`, `created_at`. The main device takes the issuing device from
   the authenticated channel, never from the envelope; a server vouches for the clients it relays
   for. Order comes from the primary's `seq`, never from `created_at`, which
   is the device clock and only informative.
5. **The primary keeps a journal** of processed commands with a gapless sequence number `seq`,
   written in the same SQLite transaction as the change. The journal is the trail of who changed
   what from which device (useful for GoBD traceability; not a compliance claim), the basis for
   later delta sync, and the recovery path after a forced promotion (point 13). One transaction
   covers only `ledger.db`. A command that also writes files stores them first under their content
   hash (repeating that is harmless) and commits the journal last; the transaction store and the
   manifest, which are rewritten in place, are the reason for open decision 1.
6. **Commands are idempotent.** The journal also records rejected and conflicting commands with
   their answer. A secondary that resends its outbox after a lost acknowledgement gets the stored
   answer, never a second booking.
7. **Updates carry preconditions; creates do not conflict.** An update or delete names the rows it
   touches and a hash of each row as the device saw it. If a row changed since, the primary does
   not apply the command and answers *conflict* with both versions. The person resolves it on any
   device, and the resolution is a new command. The hash is computed by the command layer over the
   row's canonical form, so no `updated_at` or version column has to be added to the schema. The
   preconditions cover the rows a command writes, plus any row an action declares it decides on
   (for example the invoice a payment is matched to); other reads are not checked.
8. **Answers:** *accepted*, *accepted with change* (the primary assigned an invoice number or
   normalised a field), *conflict*, *rejected* with a reason (locked period, validation, an
   unsupported schema version, a revoked device). A command that builds on a rejected or
   conflicting one (it names a row that one created or changed) is refused too, not run. Nothing is
   dropped silently: a refused command stays on the device until the person drops it.
9. **Ids:** new rows get `TEXT` ids made on the issuing device, which the primary keeps, so later
   commands in the same outbox can reference them. The three `AUTOINCREMENT` tables and the invoice
   counter are written only on the primary and need no change.

### State transfer

10. **The primary ships its whole state** as a list of files with their hashes: the ledger
    (`VACUUM INTO`), the transaction store, the manifest, the documents and the invoices, named by
    `(vault id, main device, epoch, version)`. The receiver fetches only the files it does not have.
    The version is a counter that goes up when the hash of the content changes.
    - **The main device signs the list** with its device key, and the id of a device is made from that
      key. So a server passes on exactly what it received, and a paired device cannot pass books of its
      own off as the main device's. On the first state after joining through a server, the person's
      choice of that server says which main device is meant; from then on it is fixed.
    - **The ledger is never replaced as a file**, because the app, the CLI and the MCP server may have
      it open. Its tables are emptied and filled in one transaction, by column name, with the foreign
      keys checked before the commit. The approval queue belongs to the device and is not touched.
    - Document paths travel relative to the store and are made absolute on arrival.
    - The journal travels with the ledger. A secondary recognises there which of its commands were
      processed.
    - The secondary replays its still-pending commands locally, so its view keeps showing them. A
      server does not: it passes its copy on. Deltas from the journal are a later optimisation.
    - **On a copy the store is read-only**: the ledger opens with `query_only`, every file writer
      refuses, and an action runs there only when it declares `onCopy`. A write nobody thought of
      fails loudly instead of vanishing with the next state.
11. **Version skew is explicit.** A secondary refuses a state with a newer schema than it knows
    and asks the person to update; it keeps working on its old copy, its outbox survives. The
    primary accepts commands whose action schema it still supports (each action declares a schema
    version and, when it changes, an upgrade of old inputs) and rejects newer ones. The rule for
    the person: update the primary first.
12. **Secrets do not sync.** Keyring entries stay on the device that created them; the manifest
    names them, each device fills its own. An opt-in transfer at pairing can come later.

### Promotion

13. **The epoch guards against two primaries.** Every command and snapshot names it; instances
    reject traffic from an older epoch.
    - **Taking over** is one step on the device that should be the main device (`become_main_device`):
      the epoch goes up by one. It is refused while a newer state is known to be available.
    - **The former main device** stops changing the books as soon as it meets the later epoch. Only
      the new main device itself can say so, over its authenticated channel. A paired device could still
      claim it; the person takes the books back with one step, so stopping is the safe side. Two
      main devices of the same epoch both stop. The person decides, by joining one or by taking over
      again.
    - **Every other device keeps following the main device it joined** until the person joins it to the
      new one, because otherwise any paired device could make itself the main device.
    - **What the former main device changed after its last state** is compared by journal when it joins
      the new one. What it created (contacts, time entries, own drafts, and changes to those) goes to
      the new main device as commands. The rest is listed as *not shared*: nobody knows any more what a
      changed row looked like, and a sent invoice or an ELSTER submission cannot be repeated. It also
      stays in the backup that joining makes.
    - **A copy that takes over** keeps the changes it still shows; they get their journal row there.

### Actions with effects outside the app

14. **Bank sync, mail sending, DMS upload and ELSTER submission run on the main device**, with its
    credentials. A connected client may ask for those that need nobody at the main device; what asks
    for a TAN or a sign-off is done there.
    - **ERiC runs on x86 only, so an ARM phone or tablet uses the main device's** (decided by the owner
      on 2026-12-25): the checks with ERiC and the question to the tax office run there, and the phone
      gets the answer.
    - **A return may be submitted from another device.** The person sees the released return there and
      types the certificate PIN each time. It is encrypted to a key the main device makes for this one
      submission and signs; it is stored nowhere, and a server that passes it on cannot read it.
      Capturing the figures and the release stay on the main device, and no agent can submit.

    An external action cannot share a transaction with the
    journal, so for a command of another device the main device leaves a note while it runs. If it is
    interrupted, the command is answered as rejected ("check there whether it was done") and never run
    a second time.

### Devices and channels

15. **Each instance has device keys** that never leave it: an age identity of the same kind as the
    archive key in ADR 0007 (snapshots and mailbox messages are encrypted to it), an Ed25519
    signing key and a self-signed TLS certificate. A
    headless instance reads them from a file named by `STEUER_DEVICE_KEY_FILE` (mode 0600, outside
    the data directory, not in backups; systemd credentials or a container secret where
    available), never from an environment value. On a phone the file is sealed with a key in the
    Android keystore; when that key is gone, the phone is paired again. The archive key from ADR 0007 is a different key
    and is not needed for sync.
16. **Pairing** shows a QR code on the primary with its addresses, a one-time 128-bit secret and its
    key fingerprints. The new device connects and proves the secret with a MAC over both TLS
    certificate fingerprints, so a machine in the middle cannot relay the proof; then it sends its
    public keys, and the primary adds it to its device registry. Both sides pin each other's keys;
    there is no certificate authority. The new device reads the code with its camera, or a person types or
    pastes it. **Revoking** a device removes it from the registry: it gets
    no further snapshots, its connections are refused, and its mailbox objects are ignored. It
    keeps what it already had, and the storage credentials it knew should be changed.
17. **Topology is a star with servers in between; role is not network direction.** A client talks to
    the main device or to a server, a server to the main device. Two clients never sync directly.
    Whoever can listen listens, either side may dial, and the message protocol is the same on
    every channel:

    | Channel | Encryption and identity | Needs |
    |---|---|---|
    | Local network: a UDP beacon, or the address from the QR code | WebSocket over mutual TLS, pinned certificates | nothing |
    | A direct address of the primary (port forward, reverse proxy, VPN) | same | the person's setup |
    | Storage mailbox: a folder (also Syncthing, a Nextcloud client, a USB stick), WebDAV, S3-compatible | every object age-encrypted to the reader and signed by the writer, because age alone does not authenticate the sender | the person's storage |
    | WebRTC DataChannel | DTLS with the certificate fingerprint pinned; signaling through the mailbox or the primary | a STUN server |

    The mailbox needs no simultaneous presence and works behind CGNAT, which is why it comes
    before WebRTC. Object names in the mailbox are keyed hashes, so the storage operator learns
    sizes and timing, not content or which documents repeat.

18. **The device layer comes from `@gjsify/peer`** (gjsify ADR 0156, recorded 2026-12-12): device
    keys, the certificate, the QR pairing with the MAC over both fingerprints, the device list with
    revocation, the signed beacon, the WebSocket channel over mutual TLS and the path race. Lotsman
    uses the same package. This app keeps what is its own on top: the star, the roles, the journal,
    snapshots and the mailbox. Where ADR 0156 differs in a detail (the beacon carries no device id
    in the clear; pairing itself grants no right), ADR 0156 wins.

### Frontends and platforms (recorded 2026-12-10; Android has priority since 2026-12-25)

18. **All frontends share one core.** The owner plans an **Android** version and a **web** version
    besides desktop, CLI, MCP and headless. None of them gets its own data logic: every write goes
    through the command layer, so this ADR holds for all of them. The command layer and the sync
    core therefore contain no UI code.
19. **The web version is a frontend of the instance it runs on, not a sync device.** On a server or
    NAS it is an optional UI of the headless primary, served by the same process family as `serve`.
    The browser keeps no copy and holds no device keys; its writes are local commands of that
    primary. A browser that works offline and syncs itself would be a secondary of its own kind
    (browser storage, WebCrypto) and is not planned.
20. **Exposing the web UI needs authentication and TLS first.** `steuer web` binds to `127.0.0.1` on
    purpose, because it shows figures and tax ids. It asks for the token of its start
    (`app/src/frontends/web/session-token.ts`), which keeps other programs and other users of the
    computer out. That is no login for a network. Before it may listen on a network address it needs a login (per
    person, not a shared token in a URL), TLS (its own certificate or behind the person's reverse
    proxy) and a rule that keeps the sync port and the web port apart in what they accept.
21. **Android** runs the same core through NativeScript, with gjsify's Node modules on the real
    GLib/Gio of the phone ([what was measured](../android/shared-core.md)). A phone is a client that
    dials the main device or a server.

## Order of work

1. **Command layer** (#292, useful without sync): first count the write paths exactly (the
   research note has only an estimate), then the action registry, input schemas with versions
   (from the zod schemas the MCP tools carry), the envelope, row-hash preconditions, the journal
   table, and every writer behind it, including the store package, the built-in DMS provider, the
   manifest and the settings. The transaction store gets a lock (a lock file, as the backup uses,
   or `flock` in gjsify) or moves into the ledger.

   **Sub-steps** (the first slice of the command layer, branch `feat/command-layer`):

   - **1a — done.** The journal table (`command_journal`, ledger schema v29), the envelope with
     its UUIDv7 ids, the action registry, the device id and the MCP server's write tools behind
     the layer. A write tool becomes an action of the same name, `schemaVersion: 1`, with the
     tool's own zod schema; a call runs as a command and leaves one journal row.
   - **1b — done.** The journal row belongs in the SAME transaction as the change (point 5). The
     actions open the ledger per call and commit on their own, so the journal row was written
     AFTER the action returned: a crash in between left a change without a journal row. The
     actions take a db handle, so change and journal commit together.
     - **Commands run one at a time.** A promise chain keeps them apart — the next command starts
       only after the previous one has settled, and a command that FAILS does not jam the chain.
       Two reasons: the ledger's ambient scope is a module-level variable (see below), and the
       ledger is one SQLite file, where two writers would fight over the write lock.
     - **Every action declares its `effects`:** `local` (writes only the SQLite ledger or a local
       file) or `external` (can reach the network or spawn a process). A `local` action's writes
       and its journal row commit in ONE transaction: one db, one `BEGIN`, the action inside the
       ledger's ambient scope, the journal row appended to the same db, one `COMMIT`. If the
       action THROWS, the transaction is rolled back — the change is discarded — and the
       `rejected` row is journalled in its own transaction. If the action REPORTS a failure in
       its answer (an MCP tool's `isError`), the change stays, the transaction commits, and the
       row is journalled as `rejected` inside that same transaction.
     - **An `external` action keeps the old order:** the action runs first (it may hold a network
       call), the journal row follows. A write transaction must not stay open across such a wait
       — it would block every other writer on the ledger for the length of the call. § 14's
       two-phase (prepare, then commit) is the proper fix and comes with the sync work.
     - **The classification is explicit**, in `TOOL_EFFECTS` in the MCP front-end: every write
       tool is named `local` or `external`. When in doubt: `external` — a mislabelled `local`
       action would hold the write lock across a network call, while an `external` one only
       loses the atomicity of the journal row. A tool that is not in the table runs as `external`
       and says so once on stderr; a test asserts the table is complete.
     - **Why not AsyncLocalStorage?** gjsify's does not propagate across an `await`
       (gjsify/gjsify#2818), so an async action would lose the scope halfway through. The scope
       is a module-level variable instead, which is safe only because the command layer
       serialises commands: no second command can observe the scope while it is set.
   - **1c — done.** The row-hash preconditions (point 7). The envelope carries the field from
     the start; the hashes are computed and checked.
     - **The hash** is the sha256 of the row's canonical JSON: its columns in `PRAGMA
       table_info` order, with the values as they are stored. A row that does not exist hashes
       to `null` — which means "the row must not exist yet", not "no expectation". Only the
       tables whose read tool exposes a hash are hashable (`contacts`, `contracts`, `filings`);
       a precondition on any other table is refused, not silently let through.
     - **A `local` action** checks its preconditions INSIDE its transaction, right after `BEGIN`,
       on the same db: the check and the write see one snapshot, and no other writer can slip in
       between them. A mismatch rolls the transaction back — the action never runs — and the
       `conflict` row is journalled in its own transaction, like the throw path.
     - **An `external` action** checks its preconditions in a short read BEFORE it runs: the
       action may hold a network call, and the write lock must not be held across such a wait.
       The check and the write are therefore two moments, and a row can change between them —
       § 14's two-phase (prepare, then commit) closes that window properly.
     - **A conflict answers** with the row that changed: which row, what the issuing device
       expected, what the row's hash is NOW, and the row itself — so the caller merges against
       what is there instead of guessing from a hash.
     - **"Accepted with change" is not here.** When the row changed but the change can be
       merged (two devices changed different fields), the right answer is to apply the change
       anyway and record BOTH versions. That belongs to the sync merge of § 14 — it needs the
       sync's three-way merge, not a hash compare. Until then a conflict is a conflict: the
       caller re-reads the row and sends the command again.
   - **1d — done.** Every frontend writes through the layer (point 18).
     - **1d-desktop — done.** The catalog of core write actions
       (`app/src/core/commands/catalog/`) and the `runAction` helper. Every desktop write call
       site goes through `runAction` — with three named exceptions (see
       `docs/agents/command-layer.md`). The catalog is the ONE source for every frontend: it
       carries an English `description` per action and a `.describe()` per input field, so the
       MCP server can expose every entry as a tool later.
     - **1d-cli — done.** The CLI is generated from the same catalog, with origin `cli`
       ([cli-from-catalog](../agents/cli-from-catalog.md)).
     - **1d-mcp-names — done.** Every MCP tool is a catalog action under its catalog name. The
       journal replays by command id (`envelope.id`), so the rows written under an older tool name
       stay replayable.
     - **1d-web — done.** The web UI writes through `runWebAction`, with origin `web`. A test
       (`writes-through-commands.test.ts`) fails when the desktop or the web imports a core writer.
   - **1e — done.** Files that are read, changed and written back as a whole take a lock for that time
     (`withFileLock` in `packages/store`): the transaction store, the manifest, the user settings. It
     is SQLite's lock on an empty file, so it ends with the process that holds it. A sync holds it
     only while it stores, not while it waits for the bank.
2. **Device keys, pairing, registry, revocation — done.** `app/src/core/devices/` on top of
   `@gjsify/peer`; the actions `list_devices`, `pair_device`, `update_device`, `revoke_device`; the
   headless `steuer serve`. What it settles:
   - **One node class for every kind of instance.** `DeviceNode` runs in `steuer serve` and in the
     background process of the desktop app; a lock file keeps two processes from answering for one
     device id.
   - **Pairing moves no data and sets no role.** It only makes two instances known to each other. An
     instance becomes a secondary by a separate, explicit step (`join_device`). A paired device may
     take that step, so a person pairs only devices that may hold the books.
   - **No rights per device.** All paired devices belong to one person, so a device is either paired
     or revoked. What it may do follows from its role.
   - **A fixed port (47620)**, so the address in a pairing code works after a restart and a port
     forward has something to name.
   - The demo workspace and the development build pair only with their own kind.
3. **Sync over the device channel.**
   - **3a — done.** Roles, joining (with a backup first), states, servers that pass them on, taking
     over: `app/src/core/vault/`, one part (`VaultSync`) on the same `DeviceNode` everywhere; the
     actions `get_sync_status`, `join_device`, `become_main_device`. A copy is read-only.
   - **3b — done.** Writes from a copy: `onCopy` on the action (`live`, `offline`), the outbox, answers
     and conflicts, a server that passes changes on and keeps offline ones while the main device is
     off, the changes of a former main device; the actions `list_pending_changes` and
     `discard_pending_change`. How to declare an action: [command-layer.md](../agents/command-layer.md).
   - **3c — done.** The desktop app runs the same instance and shows the devices. What it settles:
     - **The app runs the node in a child process** (`--internal-instance`), not in the window: packing
       a state hashes every document, which would stop the window from drawing. The child ends with the
       window, also when that crashes (its stdin closes).
     - **Nothing listens without a paired device.** The child runs while there is one that is not
       revoked, or while a pairing code is shown. If `steuer serve` runs the node already, the app uses
       that one.
     - **The window reads files, whoever writes them**: the device list, the presence, the role, the
       outbox, and `devices/books-changed`, which the node touches when another device changed the
       books. So the window behaves the same with its own child and with `steuer serve`.
     - **A pairing code is asked for through `devices/pairing.json`** (`pairing-desk.ts`), by the window
       and by `steuer serve --pair` in a second terminal. The file holds the secret for the five minutes
       it is good for, is readable by the owner only, and lies beside the private keys.
4. **Headless `serve`** and the direct address — **done** with steps 2 and 3a.
5. **Epoch and taking over — done** with steps 3a and 3b.
6. **Storage mailbox.** The folder is **done**: `app/src/core/vault/folder.ts`, the action `set_shared_folder`;
   then WebDAV, then S3-compatible. What it settles:
   - **It is a second way for the same things.** A copy takes the newer of the state a connected device offers and
     the one in the folder, through the same checks. The list stays the one the main device signed.
   - **Only changes that can wait go through it** (`onCopy: 'offline'`). A question, a live action or a PIN needs
     an answer now. An accepted or conflicting change comes back in the journal of the next state; only a
     refusal, which no journal names, is written into the folder.
   - **Each main device has a directory of its own**, named by a hash of its id, and only it tidies up there. So a
     former main device and the new one do not get in each other's way.
   - **One box key per directory**, an age key of the kind the archive uses, given to each reader through a "door"
     encrypted to that device. Revoking a reader makes a new key and writes everything anew. A device's own key
     for its door is derived from its device key, so there is no second secret to keep.
   - **The kind of a file shows in its name** (state, file, change, answer, door), the rest of the name is a keyed
     hash. Size and time give the kind away anyway, and the main device has to find changes it does not know.
   - **Devices still pair and join over a direct connection**, and connect once more after the folder was set: that
     is how the main device learns the key of the reader.
   - **Taking over is noticed only over a direct connection.** The folder brings no proof that the
     former main device could check without trusting the storage.
7. **WebRTC.**

The gjsify work each step needs is listed in the research note ("gjsify gaps") and is done at the
core, with tests.

## Consequences

- Invoice numbers, period locks and the `AUTOINCREMENT` tables stay where the authority is; a
  secondary cannot issue a numbered invoice offline.
- A secondary's edits are provisional until answered. The settings of the app show *pending*,
  *conflict* and *rejected* with the reason, and a banner names what was refused (#294).
- **A paired device speaks for the person.** The main device believes where a command says it came from
  (the app, the CLI, an assistant), so the approval of an assistant's write is asked on the device
  where the assistant runs. This is the same boundary as on the main device itself, where a CLI call
  counts as the person's. What must never be done from elsewhere (sign-off, period locks) does not
  travel at all. A submission travels only with the PIN typed for it, which the main device checks by
  using it; after five failures in an hour it takes none from other devices. A revoked device is refused, also for what a server still holds for it.
- A server that relays a command is trusted like any paired device: the journal names it beside the
  device the command came from, but that device does not sign the command.
- Two clients never sync with each other directly.
- The primary must be updated before the secondaries.
- The assistant writes through commands like any other caller; ADR 0005's backup and
  locked-period rules apply on the primary.

## Open decisions

1. **Raw bank transactions into the ledger?** One SQLite file makes snapshots consistent and
   removes the unlocked NDJSON rewrite; the cost is a migration of the transaction store.
2. **Documents on the phone:** all, or on demand with a cache limit?
3. **Secrets at pairing:** never, or an opt-in transfer?
4. **Public STUN servers** for the WebRTC channel: acceptable, or only the person's own?
