# Encryption at rest, serverless device sync, and the assistant's agents

Three questions, one document, because the first two share the key design:

1. Can the app keep its data encrypted on disk, or at least archived and optionally encrypted?
2. Can desktop and phone reconcile without a server of ours, finding the fastest path (LAN or
   Internet) on their own, with private storage as an optional add-on and web standards preferred?
3. What does the assistant need to catch up with lotsman, which now starts Claude Code and Pi as
   agents, and how do we make the choice and setup easy for someone who only has a Claude
   subscription?

Retrieved 2026-12-10. App at `010ea796`, lotsman 0.7.0 plus `main`.

**How to read it.** Repo facts cite `file:line` in this repo or in `JumpLink/lotsman`. Facts about
third parties link their primary source. I checked the gjsify capabilities in the gjsify checkout,
the schema and the lotsman files in the code, Anthropic's terms on the live page, the libp2p figure
at the ProbeLab report and the Iroh version on crates.io. What a background pass reported and I did
not re-check is marked *(unverified)*. Proposals are mine and marked as such.

## Takeaways

1. **Today nothing is encrypted and nothing syncs.** A backup exists (`VACUUM INTO` copy, lock,
   retention, `docs/app/backup.md`). It is the natural place to start.
2. **Start with encrypted backups in the [age](https://c2sp.org/age) format.** It is the smallest
   step, it touches no live data, and the person can decrypt with the stock `age` tool without our
   app, which matters for records kept ten years. Because age encrypts to a public recipient, an
   instance writes encrypted backups **without holding any secret**, a headless server included.
   Live encryption (SQLCipher) is core work in gjsify and waits. Decision draft:
   [ADR 0007](../adr/0007-encryption-at-rest-backups-first.md).
3. **Transport is not the hard part of sync, merging is.** The ledger is a relational application
   database with about 35 tables, not a cache. It has `AUTOINCREMENT` ids, a gap-free invoice
   counter and locked periods. The owner chose **one primary that writes and arbitrates**; the
   hard parts left are idempotent commands, lost-update detection, version skew and actions with
   effects outside the app. Decision draft: [ADR 0006](../adr/0006-primary-and-secondary-instances.md).
4. **No P2P transport reaches every network.** libp2p measured about 70 % hole-punch success.
   The robust answer to the rest is not a better transport, it is an **encrypted store-and-forward
   mailbox** (WebDAV, S3, a Syncthing folder) that two devices never need to reach at the same time.
   That is also the "optional private storage" you asked for, and it fits "reconcile when they meet
   later".
5. **The assistant is two steps behind.** ADR 0005 is only half built, the app pins lotsman
   `^0.6.0`, and **inside the Flatpak the app cannot start Claude Code or Pi at all** (no host
   spawn). The owner chose to offer Claude outside the Flatpak first and to make it work with the
   Flatpak without bundling it, see [section 4](#4-the-assistant-and-lotsman).

## 1. What the app stores today

| Place | Content | Changes how | Source |
|---|---|---|---|
| `steuererklaerung.json` | entities, accounts, settings | rewritten atomically, versioned | `app/src/core/config/manifest.ts:36-127` |
| `transactions-data/*.ndjson` + `cursors.json` | raw bank transactions per account | file rewritten whole, no file lock *(per background pass)* | `packages/store/src/transactions/store.ts:23-74` |
| `transactions-data/ledger.db` | invoices, contracts, bookings, filings, periods, audit | SQLite, WAL, `busy_timeout` 5 s, several processes write | `packages/store/src/ledger/db.ts:10-14` |
| `documents/<entity>/` | built-in DMS file bytes, metadata in `documents` table | files on disk | `packages/store/src/ledger/schema.ts:79-84` |
| `assistant-agent/` | sessions of the assistant | 0700 directory, declared `state` | `app/src/core/actions/assistant/lotsman-embed.ts:70,229-235` |
| OS keyring / DPAPI | secrets | per device, not portable | `app/src/core/secrets/store.ts:5-14` |

Writers are the desktop app, the CLI, the web UI and the resident MCP server, all on the same
`ledger.db` (`db.ts:10-14`). Searched and **not found** in `docs/` and `docs/adr/`: sync, P2P,
at-rest encryption, CRDT metadata, an archive export. Mobile is planned as a NativeScript port
(`docs/android/target-gap.md`) without a data-sync concept.

**What makes merging hard** (`packages/store/src/ledger/schema.ts`):

- Most tables use `TEXT` ids and composite keys, which merge without collisions. Three tables use
  `INTEGER PRIMARY KEY AUTOINCREMENT` (lines 77, 163, 310: `audit_log`, `invoice_events`,
  `invoice_mails`). Two devices would hand out the same id.
- `invoice_sequences.last_seq` (line 160) is a counter per entity, prefix and year. German invoices
  need consecutive numbers, so two devices issuing invoices offline is a legal problem, not a
  technical one.
- `periods` (line 73-75) carries the lock state per entity and year. A merge must refuse changes
  into a locked period (ADR 0005 already forbids them for the assistant).
- Only five `updated_at` columns exist (`grep -c`). There is no per-row version, so "which side
  changed" has to be derived.

## 2. Encryption at rest

### What gjsify provides

| Need | Available | Source |
|---|---|---|
| AES-GCM, HKDF, PBKDF2, ECDH, X25519, Ed25519 | yes | `gjsify/packages/web/webcrypto/src/subtle.ts` |
| Argon2id, ChaCha20-Poly1305 | **no** (also only a WICG draft in browsers: [Modern Algorithms](https://wicg.github.io/webcrypto-modern-algos/)) | same file; draft link |
| SQLite | `node:sqlite` is `@gjsify/sqlite-native`, "libsqlite3 itself" | `packages/node/sqlite/src/database-sync.ts:3` |

### Options

| Option | Protects | Cost | Verdict |
|---|---|---|---|
| Full-disk encryption (LUKS, FileVault, BitLocker) | stolen device | none for us; document it | assume as baseline, say so in the manual |
| **Encrypted backup** (age, to the vault's archive key) | copies of the data: backup folder, cloud, USB stick | small: encrypt the backup output | **do first** |
| Per-file envelope encryption of NDJSON and documents | live files at rest | medium, key access for CLI, MCP and app | after the key design |
| SQLCipher for `ledger.db` ([SQLCipher](https://github.com/sqlcipher/sqlcipher): AES-256, `PRAGMA key`) | live database at rest | **core change**: gjsify would have to link SQLCipher instead of plain libsqlite3; every process (app, CLI, MCP) then needs the key | defer; revisit with sync |
| Own container with WebCrypto (AES-GCM + PBKDF2) | same as age | we own a format forever, PBKDF2 instead of Argon2 | **not recommended**; age is a published spec |

age's passphrase mode uses scrypt, so the Argon2 gap in WebCrypto does not matter for backups. The
JS implementation [typage](https://github.com/FiloSottile/typage) (`age-encryption` 0.3.1 on npm)
depends only on `@noble/ciphers`, `@noble/curves`, `@noble/hashes`, `@noble/post-quantum` and
`@scure/base` (`npm view`, 2026-12-10): pure JavaScript, so the missing ChaCha20-Poly1305 in
gjsify does not block it. The spike (#290) confirmed it under GJS, interoperable with the stock
`age` tool in both directions, post-quantum recipients included; numbers in ADR 0007.

### What at-rest encryption does not do

It does not protect a running session, malware running as the person, or the assistant, which reads
the data on purpose. State this plainly in the privacy page rather than selling it as full
protection. The threat it addresses is lost devices and copied backups.

### Keys

The first draft had one vault key shared by all devices. The revised drafts split it in two,
because the jobs differ:

| Key | Job | Where it lives | Revocation |
|---|---|---|---|
| **Archive key** (one age identity per vault, [ADR 0007](../adr/0007-encryption-at-rest-backups-first.md)) | backups and archives; only *restoring* needs the secret half | recovery sheet, passphrase-encrypted identity file next to the backups, optionally the keyring of UI devices | rotate; old identities stay in the identity file |
| **Device keys** (age identity, Ed25519, TLS certificate per instance, [ADR 0006](../adr/0006-primary-and-secondary-instances.md)) | sync channel, snapshots, mailbox messages | keyring, or `STEUER_DEVICE_KEY_FILE` on a headless instance | drop from the primary's registry; no re-keying of the vault |

Keyring access today goes through `secret-tool`, Keychain and DPAPI
(`app/src/core/secrets/store.ts:5-14`). Whether the Flatpak Secret portal works for our app id,
and the Android Keystore from the NativeScript side, are *unverified*.

## 3. Serverless sync

### Transport and NAT traversal

"No server of ours" and "works through every NAT" cannot both hold with a pure peer connection.
Every system below needs a third party for the failing cases, or accepts failure.

| Option | LAN and Internet automatically | Needs an operator | Fit for gjsify | Status |
|---|---|---|---|---|
| **WebRTC** DataChannel ([W3C](https://w3c.github.io/webrtc-pc/), [RFC 9429](https://www.rfc-editor.org/rfc/rfc9429.pdf)) | ICE tries host, server-reflexive and relay candidates | signaling (QR or relay) and **TURN** for hard NATs | **yes**: `@gjsify/webrtc` over GStreamer `webrtcbin` and libnice, prebuilds for Linux and macOS, none for Windows (`packages/web/webrtc/README.md`); the GStreamer plugins must exist in the Flatpak runtime *(unverified)* | the only web standard on the table |
| **libp2p** (DCUtR, Circuit Relay v2) | yes | relay nodes | JS libp2p exists, GJS run *unverified* | about **70 %** conditional hole-punch success, ProbeLab [rfm15](https://github.com/plprobelab/network-measurements/blob/master/results/rfm15-nat-hole-punching.md); the background pass also reported that about 29 % fail earlier *(unverified)* |
| **Iroh** (QUIC, relay plus hole punching, MIT or Apache-2.0) | "direct whenever it can, relay otherwise" ([README](https://github.com/n0-computer/iroh)) | relays; n0 runs public ones, self-hosting possible | Rust crate 1.6.0 (crates.io, 2026-12-02); other languages through [iroh-ffi](https://github.com/n0-computer/iroh-ffi); GJS only as sidecar or FFI | no published success rate found |
| **Hyperswarm / HyperDHT** | DHT lookup plus UDP hole punching | DHT bootstrap nodes | Node.js; GJS *unverified* | active, no measured rate found |
| **Syncthing** (BEP, local discovery, relays; [specs](https://docs.syncthing.net/specs/bep-v1.html), MPL-2.0) | yes | optional discovery and relay servers | external program, not a library | solves file folders, not ledger merge |
| **Tailscale / WireGuard** | behaves like one LAN after login | coordination service or own setup | external | user-side setup, not an embedded protocol |
| **WebTransport** | no, client to server only | a server | not in gjsify | P2P is [only exploratory](https://github.com/w3c/webtransport/issues/590) |

### Local discovery

mDNS and DNS-SD are not a web standard; browsers use mDNS only to hide ICE candidate IPs. Under GJS
the options are Avahi over its D-Bus API through Gio (no typelib needed), UDP multicast through
`node:dgram` (API present in gjsify, see [gjsify gaps](#gjsify-gaps)), and Android NSD. A small
beacon in the style of [Syncthing local discovery](https://docs.syncthing.net/specs/localdisco-v4.html)
(announce device id and port) is the least moving parts. Proposal: beacon plus a manual address that
the QR code also carries.

### Pairing

A QR code carrying a 128-bit random secret needs no PAKE, because nothing guessable is typed. PAKE
(SPAKE2) or Noise is only needed for a short code the person types; WebCrypto has no SPAKE2 and a
JS library *(unverified)* would be needed. Proposal: QR first, typed code later if wanted. The QR
carries the primary's addresses, the secret and its key fingerprints; the new device answers with
its public keys. No vault key travels: backups need only the public archive recipient (section 2),
and sync uses per-device keys (ADR 0006, points 15 and 16).

### Merge model

| Model | How it merges | Audit and locked periods | Verdict |
|---|---|---|---|
| **Single writer, handover** | one device writes; the other pulls a consistent snapshot; version vector detects "both changed" and stops | audit log stays linear; locks trivially hold | too strict: a secondary could not edit offline |
| **Operation log with app rules** | every write is a signed operation; merge replays operations with our rules (reject into locked period, fresh ids, number ranges) | best audit trail, hash chain possible | **chosen, with one arbiter**: ADR 0006 combines both rows above. Because only the primary applies operations, the `AUTOINCREMENT` tables stay |
| **CRDT on SQLite** (cr-sqlite) | automatic convergence per row | convergence is not business correctness: two valid merges can still be a wrong ledger | not recommended; loadable extension into libsqlite3 is also core work |
| **Document CRDT** (Automerge, Yjs, Loro) | automatic | same objection | only for unimportant metadata |
| **File sync** (Syncthing on the data folder) | by file, conflict copies | SQLite files and live WAL must never be synced as plain files | only for documents and backups |

The business rules decide the design, not the library: invoice numbers, locked periods and
`AUTOINCREMENT` ids all need one authority. The owner chose it: see
[Decided direction](#decided-direction-primary-and-secondary-instances).

### Web standards, honestly

| Standard | Use here | Gap |
|---|---|---|
| WebRTC DataChannel | the transport for devices that do reach each other | signaling and TURN are not standardized |
| WebCrypto | AES-GCM, HKDF, X25519, Ed25519 | no Argon2, no ChaCha20-Poly1305, no secret storage |
| Streams | chunked encrypt and transfer | no protocol |
| fetch and WebSocket | WebDAV, S3, a relay | none |
| IndexedDB, OPFS, File System Access | browser storage only | not the GJS file model |
| Web Locks | same-process coordination | no cross-device lock |
| WebTransport | none | no P2P |

Bottom line: the standards cover primitives and one transport. Discovery, pairing, recovery and
merge stay ours.

### What others learned

- **Syncthing:** discovery, relay and data protocol are separate layers, and conflicts become
  visible copies. Good for folders, too weak for a ledger.
- **Iroh and libp2p:** prefer a direct path, keep a cheap relay as fallback, make the public key the
  identity. Success is high, never 100 %.
- **Actual Budget** and **Standard Notes** *(background pass, unverified in detail)*: finance and
  notes sync work with client-side encryption and a plain sync service that only sees ciphertext.
  That is the mailbox pattern, minus the account.
- **Briar, Berty, Anytype:** identity and pairing are the real UX cost of P2P *(unverified in
  detail)*.
- **Ink & Switch local-first essay** states the ideal; for money data we add hard invariants.

### Decided direction: primary and secondary instances

The owner decided on 2026-12-10: one instance, chosen by the person (by default the first one set
up), is the **primary**. It alone writes the authoritative data and resolves conflicts. Any other
instance is a **secondary** that edits offline and sends its edits as commands. The app works fully
offline and syncs in the local network; Internet transport and online storage are optional, with
several backends. The primary may run headless on a server or NAS, or be a desktop or phone.
Android must not hold back the transport choice.

The design lives in [ADR 0006](../adr/0006-primary-and-secondary-instances.md), not here, so there
is one version of it. What the revision on 2026-12-10 added to the first draft, and why:

| Added | Why the first draft was not enough |
|---|---|
| Idempotent commands (processed ids stored with their answer) | an acknowledgement lost on a flaky link would book an edit twice |
| Row-hash preconditions and a *conflict* answer | "the primary decides" alone silently overwrites the primary's newer edit with the secondary's older one (lost update) |
| A journal of accepted commands on the primary, including its own writes | trail per device; recovery after a forced promotion; later deltas |
| Schema versions on snapshots and commands, "update the primary first" | a phone with an older app would open a newer snapshot or send inputs the primary no longer understands |
| Two-phase actions with outside effects, run on the device with the credentials | a headless primary cannot ask for a FinTS TAN or an ELSTER PIN |
| Secrets stay per device | they live in each device's keyring today and should not travel by default |
| Separate archive and device keys | revoking a device no longer means re-keying every backup; backups need no secret on the server |
| Signed mailbox objects | age does not authenticate the sender; anyone who can write to the folder could inject commands |

**Prerequisite, checked 2026-12-10: the command model needs new groundwork.** There is no action
registry and no generic command envelope. `app/src/core/actions/index.ts` only re-exports named
functions (59 files). Frontends call them directly, and the MCP server registers each tool by hand
with a per-tool zod `inputSchema` (`app/src/frontends/mcp/server.ts:58-127`,
`app/src/frontends/mcp/tools/transactions.ts:17-30`; zod is a dependency, `app/package.json:94`).
A background pass estimated that 60 to 70 percent of the business writes go through those
functions *(an estimate, not a count)*. Writers outside them include the store package
(`packages/store/src/transactions/store.ts`, `ledger/periods.ts`), the built-in DMS provider
(`packages/dms/src/builtin-provider.ts`), the manifest and settings writers, and CLI exporters.
The assistant change log records tool, field names and outcome, not values
(`app/src/core/actions/assistant/change-log.ts:4-47`), so it cannot be replayed. The ledger schema
is versioned (`SCHEMA_VERSION = 27`, `packages/store/src/ledger/schema.ts:22`), which the version
rule in ADR 0006 builds on.

### Mobile first and Priel

The owner builds the app mobile first, for touch, and will use [Priel](https://github.com/JumpLink/priel) (the
owner's own Adwaita widget library, C on GTK 4, LGPL, read through GIR from GJS) for touch and
mobile quality. Priel is developed by the owner and can be extended for this app. Read from its
`src/` and `docs/plan/README.md` on 2026-12-10: it has swipe rows, pull-to-refresh, adaptive pane,
view pager, keyboard inset, composer bar and filter chip; API 0 is not frozen and there is no
release yet. The app does not use it today (searched `docs/` and `app/package.json`: no hit).

What follows for this research (proposals):

- **The phone is mostly a secondary that is open for short moments.** Mobile systems limit work in
  the background, so the secondary should dial the primary when the app opens or on request, not
  run a resident sync service. This is why ADR 0006 separates role and network direction.
- **Sync UI maps onto Priel widgets.** Pull-to-refresh is the natural "sync now". The list of
  pending and rejected commands is a list of rows where a swipe retries or discards. Pairing needs
  a camera view for the QR code (`@gjsify/media-capture`, QR decoding unchecked).
- **Android is a Priel goal, not a blocker.** Priel is GTK today and does not run on Android. The
  owner wants to support Android in Priel in the long run, so the frontend question does not
  constrain this design. The sync core and the action layer stay free of UI code either way.
- **Packaging cost:** `libpriel` has to be a module in the Flatpak manifest and in every other
  channel, pinned to a commit while API 0 moves. Priel's own plan holds the Lotsman composer
  (P43) until its decisions D1 and P100, which also gates the assistant pane on the phone.

### gjsify gaps

Measured on 2026-12-10 in a fresh worktree of `gjsify/gjsify` at `origin/main`. Paths are relative
to its `packages/`. I re-checked the rows marked ✓ myself; the others come from a background pass
with `file:line` evidence that I did not open.

| Need (ADR 0006 / 0007 step) | State | Evidence |
|---|---|---|
| TLS server with client certificates (mutual TLS) | present ✓ | `node/tls/src/tls-server.ts:2` |
| Pinning the peer | certificate fingerprint through our own `checkServerIdentity`; no SPKI pinning | background pass |
| TLS `minVersion`, `ciphers` | **inert**, GnuTLS decides ✓ | `node/tls/src/index.ts:6-7` |
| WebSocket server over TLS | present, lifecycle tested ✓ | `node/ws/src/wss-lifecycle.spec.ts` |
| scrypt, HKDF, X25519, Ed25519, AES-GCM | present ✓ | `node/crypto/src/scrypt.ts`; `web/webcrypto/src/subtle.ts` |
| ChaCha20-Poly1305, Argon2 | **missing** ✓ (a test asserts `CHACHA20` is rejected) | `web/webcrypto/src/index.spec.ts:1595-1600`; not needed by typage |
| UDP multicast and broadcast (beacon) | API present ✓, behaviour per background pass | `node/dgram/src/index.spec.ts:70-74` |
| mDNS / DNS-SD | **missing** ✓ (no Avahi or mDNS code) | grep over `node`, `web`, `gjs` |
| File locks (`flock`) | **missing** ✓ | grep over `node/fs/src` |
| SQLite hot backup (`backup()`), loading extensions, SQLCipher | **missing** ✓ (only stubs in the browser build); `VACUUM INTO` works through `exec` | `node/sqlite/src/browser.ts:80-84`; nothing in `database-sync.ts` |
| Generic WebDAV client | **missing**: `gjs/dav` is CalDAV and CardDAV over `fetch` ✓ | `gjs/dav/README.md:3` |
| S3 client | **missing** ✓ | no package |
| WebRTC DataChannel | present (binary, two peers in one process, `restartIce`); needs system GStreamer and libnice | background pass; `web/webrtc/README.md` |
| Windows | native bridges (TLS, SQLite, HTTP/2, WebRTC) have no Windows prebuild | package list ✓; background pass |
| Android (NativeScript) | client and bridge paths only: no server stack, no WebRTC, crypto limited to hash, HMAC and random | background pass |

What this means per step (proposals; each item is core work in gjsify with tests):

| Step | gjsify work | Can the app proceed without it? |
|---|---|---|
| ADR 0007 backups | none (spike #290); a streaming tar writer if none runs under GJS | yes |
| ADR 0006 command layer | `flock` in `node:fs` | yes, with a lock file like the backup's |
| Local-network channel | SPKI pinning (optional); mDNS via Avahi's D-Bus API over Gio, which needs no typelib | yes: UDP beacon and the QR address |
| Storage mailbox | a generic WebDAV client (extend `@gjsify/dav`); an S3 client with SigV4 on `fetch` | folder backend first, needs neither |
| WebRTC | Windows prebuild; GStreamer `webrtcbin` and libnice in the Flatpak runtime *(unverified)* | yes, it is the last channel |
| Android | server stack, WebRTC and WebCrypto on NativeScript | a phone secondary only dials and needs no server stack; a phone *primary* is reached through the mailbox or WebRTC until it has one |
| Live encryption (later) | a SQLCipher build of `sqlite-native` | yes, deferred |

## 4. The assistant and lotsman

### What lotsman does now

- It starts **three agents** from fixed launchers: opencode (default, bundled), Claude through
  `claude-agent-acp`, Pi through `pi-acp` (`packages/core/src/agents/launcher.ts:21`). Claude and Pi
  are *host only*, lotsman bundles neither (`docs/claude-code.md:49`, `docs/pi.md:9-16`).
- **Claude login stays outside lotsman by design** (`docs/claude-code.md:52-53`): the person runs
  `claude` in a terminal. Lotsman never opens, proxies or stores a Claude flow.
- **Pi** needs two npm packages, Node 22+ and a `pi` of at least 0.99.0, and logs in with `/login`.
  Pi lists no Anthropic subscription, only `ANTHROPIC_API_KEY`
  ([subscriptions](https://docs.pi.dev/latest/subscriptions), *background pass*). `pi-acp` does not
  forward MCP servers, so lotsman ships a Pi extension the person installs by hand
  (`docs/pi.md:61`, `docs/adr/0026-mcp-servers-for-pi.md`).
- **Released versus main:** 0.7.0 (2026-11-21) has push-to-talk and makes GStreamer a hard GUI
  dependency. The agent picker per chat, the usage indicator, the context limit and Pi are **on
  `main` only** (`CHANGELOG.md`, `docs/adr/0017-usage-indicator.md`, background pass).

### What the app does now

- It pins `@lotsman/*` to `^0.6.0`, which excludes 0.7.0 (`app/package.json:68-70`).
- It **hard-wires opencode**: `resolveLotsmanAgentIn` returns `{ id: 'opencode', source }`
  (`lotsman-embed.ts:306-309`), and inside a Flatpak the source is forced to `bundled` because the
  sandbox lacks host spawn (`lotsman-embed.ts:290-300`).
- ADR 0005 step 3 is open, as known: `lotsmanMcpLaunch` still sets `readOnly: true`
  (`lotsman-embed.ts:105`) and no `hostTools` reach the pane, so tiers A and B exist only in the
  gate. The header comment at `lotsman-embed.ts:19-21` still states the old read-only rule.
- Not passed to lotsman: `newChatAgents`, `hostTools`, `contextLimit`, `toolPresenter`,
  `allowCustomProviders`.
- `docs/app/lotsman-entwicklung.md:6,10` still says 0.3.0 *(background pass)*.

### Claude subscription: what Anthropic's terms allow

From [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance), read on
2026-12-10, for products that run Claude Code:

- "The Claude Code binary must not be modified", and a product may not "remove, disable, or
  restrict any authentication method built into it (including methods that permit signing in with a
  Claude account or the user's own API key)".
- "Customers may not pay for, resell, or intermediate Claude usage on their end users' behalf. Each
  end user must authenticate with their own Anthropic API key, Claude subscription plan credentials,
  or 3P inference provider credential."
- The page says it does not prevent "an end user from signing in to the unmodified Claude Code
  binary with their own Claude subscription".

So a flow where the person installs and signs in to the unmodified Claude Code themselves fits. A
flow where the app collects, stores or forwards subscription credentials does not, and the app
should never build one. Whether the subscription is billed correctly through `claude-agent-acp` is
still open in lotsman itself (`docs/roadmap.md:17`).

### The sandbox problem

The Flatpak is the main channel, and it deliberately has no `org.freedesktop.Flatpak` permission
(`lotsman-embed.ts:286-289`). Claude Code and Pi are host-only. Three ways out, each with a cost:

| Way | Effect | Cost |
|---|---|---|
| **A. Per-user install into the sandbox** (lotsman ADR 0006: pinned archive, sha256 checked, the person is asked first) | works inside the Flatpak, no new permission | lotsman's own rule says bundling Claude "needs the Commercial Terms" (`docs/claude-code.md:49`); a user-triggered download is a grey zone that only Anthropic can settle. Needs a catalog entry for `claude-agent-acp` plus the Claude CLI |
| **B. Host spawn permission** | reuses the person's own `claude` and login | Flathub review dislikes `org.freedesktop.Flatpak`; widens the sandbox next to tax data. Not recommended |
| **C. Claude only outside the Flatpak** (deb, AppImage, source), opencode and API key inside | no legal question, no permission | Flatpak users with only a Claude subscription are left out |

**Decided by the owner on 2026-12-10: C for now, but Claude must still work with the Flatpak.** The
app neither bundles nor downloads Claude Code. A person who installed and signed in to the
unmodified Claude Code on the host should be able to use it from the Flatpak build. Ways to get
there without bundling, to be measured before one is chosen (proposals):

| Candidate | Sandbox cost | Open question |
|---|---|---|
| A host-side bridge: the person starts `claude-agent-acp` (or a small lotsman host command) on the host, the Flatpak app talks ACP to it over a Unix socket in a directory both can reach | a socket path, no spawn permission | does lotsman have an ACP transport other than a child's stdio? |
| Running the person's own install inside the sandbox through read-only access to its directories (`~/.local/share/claude`, `~/.claude`) | filesystem permissions next to tax data; Flathub review | does the binary and `claude-agent-acp` (Node) run in the GNOME runtime? Is this still "not bundled"? |
| Host spawn (way B) | `org.freedesktop.Flatpak` | Flathub review; rejected above |

Asking Anthropic (way A) stays possible later.

### Making choice and setup easy (proposal)

1. **Detect, do not configure.** One "Assistant setup" page lists each agent with a state:
   ready, installed but not signed in, missing. It uses lotsman's existing detection
   (`lotsman agents`, `app/src/frontends/cli/agents.ts:181-200`) instead of a second one.
2. **A single recommended path per situation.** "I have a Claude subscription" shows exactly three
   steps: install `claude`, run `claude` once and sign in, press "Check again". No login screen of
   our own (`docs/claude-code.md:52`). "I have an API key" and "I have nothing" lead to opencode,
   which needs nothing in the Flatpak.
3. **Say what the subscription buys.** One honest sentence, with a link to Anthropic's terms, that
   billing through the adapter is unconfirmed.
4. **Pi last.** It needs Node, two packages and a hand-installed extension, and no Claude
   subscription. Offer it from the agent list for people who already use it, do not recommend it.
5. **Upstream first.** The shared parts belong in lotsman: the setup page as a widget option, the
   agent picker already on `main`, a remembered choice (`docs/roadmap.md:18` says it is not
   remembered). The app then passes `newChatAgents` instead of hard-wiring opencode.

### Order of work (proposal)

1. Finish ADR 0005 step 3, otherwise every statement about write tiers is false. It does not need
   the agent picker.
2. Fix the stale docs in one commit: `lotsman-embed.ts:19-21`, `lotsman-entwicklung.md:6,10`,
   lotsman `README.md:14,150` (still says one adapter).
3. Lotsman target, decided 2026-12-10 (owner left it to me): move to the published `^0.7.0` now.
   It brings push-to-talk and a GStreamer requirement. The agent picker and usage indicator come
   with the next npm release, which is published by hand and not urgent, because lotsman has no
   users yet. The GStreamer
   requirement is not extra weight for this app in the long run: the WebRTC channel of ADR 0006
   needs GStreamer in the Flatpak too.
4. Then the setup page, after lotsman has released the picker.

## 5. Overall order (proposal)

Four tracks. Tracks A, B and D do not depend on each other and can run side by side; C waits for A
and B.

| Track | Steps | Issues | Waits for |
|---|---|---|---|
| **A. Encryption** | age spike (done); archive key, recovery sheet, passphrase identity file; encrypted backup and restore; privacy text | #290, #291 | nothing |
| **B. Command layer** | measure the write paths exactly; registry and envelope; journal; row-hash preconditions; move the bypassing writers behind it; transaction store lock | #292 | nothing |
| **C. Sync** | device keys and pairing; local-network channel; headless `serve`; epoch and promotion; mailbox; WebRTC | #293 | A (key handling), B |
| **D. Assistant** | ADR 0005 step 3; stale docs; lotsman `^0.7.0`; Claude with the Flatpak without bundling; setup page | none yet | the setup page waits for the next lotsman npm release |
| later | sync UI and touch widgets with Priel | #294 | C |
| later, no priority | web UI of a headless primary on a server or NAS: login, TLS, network binding | none | C (headless `serve`) |
| later, no priority | Android (NativeScript) on the same core | none | gjsify NativeScript gaps |

The owner plans an Android and a web version on the same code as desktop, CLI and headless
(recorded 2026-12-10, not a priority). They change nothing in tracks A to C as long as the command
layer and the sync core stay free of UI code. The web version is a frontend of the instance it runs
on, not a sync device; `steuer web` exists but binds to `127.0.0.1` without a login
(`app/src/frontends/web/server.ts:10-11,56`), so authentication and TLS come before any exposure.
Details: [ADR 0006](../adr/0006-primary-and-secondary-instances.md), points 18 to 21.

ADR 0005 step 3 lets the assistant write through today's action functions. When track B lands, the
assistant's writes move onto the command layer like every other caller; step 3 does not have to
wait for it.

## Decisions for you

Answered on 2026-12-10: one primary, chosen by the person, writes and arbitrates; the primary
assigns invoice numbers; a key file on a headless instance is acceptable; the app works fully
offline with optional Internet transport and storage; Android and Priel are no blocker; sync core
and encryption before the UI.

Also answered on 2026-12-10:

1. **Threat model:** lost devices and copied backups are enough for now. A compromised user session
   is out of scope; both ADRs build on this.
2. **Claude in the Flatpak:** way C for now, and it must still work with the Flatpak (see [The
   sandbox problem](#the-sandbox-problem)).
3. **Lotsman target:** `^0.7.0` now; the picker arrives with the next npm release.

Still open, in the ADRs: raw bank transactions into the ledger, documents on the phone, secrets at
pairing, public STUN servers and invoice number ranges (ADR 0006, "Open decisions").

## Open points

- A tar writer that streams under GJS (the rest of spike #290 is answered).
- SPAKE2 and libp2p under GJS (only needed for a typed pairing code or a libp2p channel, neither
  planned).
- GStreamer `webrtcbin` and libnice plugins in the Flatpak runtime; Secret portal for our app id.
- Android Keystore from the NativeScript side.
- Iroh and Hyperswarm success rates: none found in primary sources.
- Legal retention rules for tax records (GoBD immutability and traceability) were not assessed. The
  journal in ADR 0006 helps traceability, but ask a professional before claiming compliance.
