# Encryption at rest, serverless device sync, and the assistant's agents

Three questions, one document, because the first two share one key hierarchy:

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
2. **Start with encrypted backups in the [age](https://github.com/C2SP/C2SP/blob/main/age.md)
   format.** It is the smallest step, it touches no live data, and the person can decrypt with the
   stock `age` tool without our app, which matters for records kept ten years. Live encryption
   (SQLCipher) is core work in gjsify and should wait until the sync key design is fixed.
3. **Transport is not the hard part of sync, merging is.** The ledger is a relational application
   database with about 35 tables, not a cache. It has `AUTOINCREMENT` ids, a gap-free invoice
   counter and locked periods. Begin with *one writer at a time plus conflict detection*, not a CRDT.
4. **No P2P transport reaches every network.** libp2p measured about 70 % hole-punch success.
   The robust answer to the rest is not a better transport, it is an **encrypted store-and-forward
   mailbox** (WebDAV, S3, a Syncthing folder) that two devices never need to reach at the same time.
   That is also the "optional private storage" you asked for, and it fits "reconcile when they meet
   later".
5. **The assistant is two steps behind.** ADR 0005 is only half built, the app pins lotsman
   `^0.6.0`, and **inside the Flatpak the app cannot start Claude Code or Pi at all** (no host
   spawn). That is a decision for you, see [section 4](#4-the-assistant-and-lotsman).

## 1. What the app stores today

| Place | Content | Changes how | Source |
|---|---|---|---|
| `steuererklaerung.json` | entities, accounts, settings | rewritten atomically, versioned | `app/src/core/config/manifest.ts:36-127` |
| `transactions-data/*.ndjson` + `cursors.json` | raw bank transactions per account | file rewritten whole, no file lock *(per background pass)* | `packages/store/src/transactions/store.ts:23-74` |
| `transactions-data/ledger.db` | invoices, contracts, bookings, filings, periods, audit | SQLite, WAL, `busy_timeout` 5 s, several processes write | `packages/store/src/ledger/db.ts:10-14` |
| `documents/<entity>/` | built-in DMS file bytes, metadata in `documents` table | files on disk | `packages/store/src/ledger/schema.ts:79-84` |
| `assistant-agent/` | sessions of the assistant | 0700 directory, declared `state` | `app/src/core/actions/assistant/lotsman-embed.ts:70,229-235` |
| OS keyring / DPAPI | secrets | per device, not portable | `app/src/core/secrets/*` *(per background pass)* |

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
| **Encrypted backup** (age, passphrase recipient) | copies of the data: backup folder, cloud, USB stick | small: encrypt the backup output | **do first** |
| Per-file envelope encryption of NDJSON and documents | live files at rest | medium, key access for CLI, MCP and app | after the key design |
| SQLCipher for `ledger.db` ([SQLCipher](https://github.com/sqlcipher/sqlcipher): AES-256, `PRAGMA key`) | live database at rest | **core change**: gjsify would have to link SQLCipher instead of plain libsqlite3; every process (app, CLI, MCP) then needs the key | defer; revisit with sync |
| Own container with WebCrypto (AES-GCM + PBKDF2) | same as age | we own a format forever, PBKDF2 instead of Argon2 | **not recommended**; age is a published spec |

age's passphrase mode uses scrypt, so the Argon2 gap in WebCrypto does not matter for backups. The
JS implementation [typage](https://github.com/FiloSottile/typage) is the candidate library *(whether
it runs under GJS is unverified; measure it in a spike before committing)*.

### What at-rest encryption does not do

It does not protect a running session, malware running as the person, or the assistant, which reads
the data on purpose. State this plainly in the privacy page rather than selling it as full
protection. The threat it addresses is lost devices and copied backups.

### Keys

- **Linux:** libsecret or the Flatpak `org.freedesktop.portal.Secret` portal. Whether the portal
  works for our app id is *unverified*.
- **Android:** Android Keystore, binding from the NativeScript side *unverified*.
- **Recovery:** a passphrase wraps a random 32-byte vault key; a printable recovery key is the
  second wrapper. Without one of the two the data is gone, which the first-run text must say.
- **One vault key, wrapped per device and per passphrase** (proposal). Then a device joins by
  receiving the wrapped key, and revocation means a new key epoch. A revoked device keeps what it
  already had.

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
the options are Avahi over GObject introspection *(typelib availability unverified)*, UDP multicast
through `node:dgram` (the package exists in gjsify, behaviour unverified), and Android NSD. A small
beacon in the style of [Syncthing local discovery](https://docs.syncthing.net/specs/localdisco-v4.html)
(announce device id and port) is the least moving parts. Proposal: beacon plus a manual address that
the QR code also carries.

### Pairing

A QR code carrying a 128-bit random secret needs no PAKE, because nothing guessable is typed. PAKE
(SPAKE2) or Noise is only needed for a short code the person types; WebCrypto has no SPAKE2 and a
JS library *(unverified)* would be needed. Proposal: QR first, typed code later if wanted. The QR
exchanges device public keys (X25519 and Ed25519 exist in gjsify) and hands over the wrapped vault
key from section 2.

### Merge model

| Model | How it merges | Audit and locked periods | Verdict |
|---|---|---|---|
| **Single writer, handover** | one device writes; the other pulls a consistent snapshot; version vector detects "both changed" and stops | audit log stays linear; locks trivially hold | **start here** |
| **Operation log with app rules** | every write is a signed, content-addressed operation; merge replays operations with our rules (reject into locked period, fresh ids, number ranges) | best audit trail, hash chain possible | next step; needs `AUTOINCREMENT` replaced by device-scoped ids |
| **CRDT on SQLite** (cr-sqlite) | automatic convergence per row | convergence is not business correctness: two valid merges can still be a wrong ledger | not recommended; loadable extension into libsqlite3 is also core work |
| **Document CRDT** (Automerge, Yjs, Loro) | automatic | same objection | only for unimportant metadata |
| **File sync** (Syncthing on the data folder) | by file, conflict copies | SQLite files and live WAL must never be synced as plain files | only for documents and backups |

The business rules decide the design, not the library: invoice numbers (issue only on one
designated device, or reserve number ranges per device), locked periods (a lock operation wins,
later operations into the period go to a quarantine list for the person), and `AUTOINCREMENT` ids.
These are proposals from the schema reading, to be confirmed with you.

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

### Stages (proposal)

| Stage | Content | Needs |
|---|---|---|
| 0 | encrypted backup (age), vault key, recovery key, privacy text | spike: typage under GJS; key storage on Flatpak |
| 1 | QR pairing, LAN beacon, one-writer handover with conflict detection | WebRTC or plain TCP on the LAN; Flatpak network permission |
| 2 | encrypted store-and-forward mailbox: WebDAV or S3 or a Syncthing folder | one transport interface; clients only upload ciphertext |
| 3 | operation log with merge rules, device-scoped ids | schema migration; invoice number rule |
| 4 | Internet P2P as an optional accelerator (WebRTC with STUN, or an Iroh sidecar) | decision on public relays |

Stage 2 comes before Internet P2P on purpose: it works through CGNAT and firewalls, needs no
simultaneous presence and covers the case where hole punching fails.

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

Recommendation: ask Anthropic through the contact path their page names (A needs a written
answer), and until then ship **C**. It keeps the app clean and loses nothing that exists today.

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

1. Finish ADR 0005 step 3, otherwise every statement about write tiers is false.
2. Fix the stale docs in one commit: `lotsman-embed.ts:19-21`, `lotsman-entwicklung.md:6,10`,
   lotsman `README.md:14,150` (still says one adapter).
3. Choose the lotsman target: `^0.7.0` brings push-to-talk and a GStreamer requirement; the agent
   picker and usage indicator need a release after 0.7.0 or a commit pin.
4. Then the setup page, after lotsman has released the picker.

## Decisions for you

1. **Threat model for stage 0:** lost devices and copied backups only, or also a compromised user
   session (then the answer is different and much heavier)?
2. **Concurrent editing:** is "one device writes at a time, the other takes over" acceptable for
   desktop and phone, or must both edit offline and merge?
3. **Invoice numbers across devices:** issue only on one designated device, or reserve ranges per
   device?
4. **Third-party infrastructure:** are public STUN servers and, later, public relays acceptable, or
   only the mailbox and the LAN?
5. **Claude in the Flatpak:** ask Anthropic (way A), or ship way C now?
6. **Lotsman target:** `^0.7.0` now, or wait for the release with the agent picker?

## Open points

- typage, SPAKE2 and libp2p under GJS; Avahi typelib and `node:dgram` multicast under GJS.
- GStreamer `webrtcbin` and libnice plugins in the Flatpak runtime; Secret portal for our app id.
- Android Keystore from the NativeScript side.
- Iroh and Hyperswarm success rates: none found in primary sources.
- Legal retention rules for tax records (GoBD-style immutability) were not assessed; ask a
  professional before claiming compliance.
