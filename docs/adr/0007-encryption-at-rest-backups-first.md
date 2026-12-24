# 7. Encryption at rest: encrypted backups first

- Status: **Proposed** (direction agreed on 2026-12-10; details below await review). All steps are
  **planned, not implemented**.
- Date: 2026-12-10
- Deciders: Pascal Garber
- Related: [research note](../research/sync-encryption-assistant.md),
  [backup](../app/backup.md), [ADR 0005](0005-assistant-writes-in-two-tiers.md),
  [ADR 0006](0006-primary-and-secondary-instances.md)

## Context

Nothing the app stores is encrypted, and there is no archive format. The backup (`VACUUM INTO`
copy, lock, retention 10) writes a folder with the ledger, the transaction store and downloaded
invoices in the clear (`docs/app/backup.md`). Tax records are kept for about ten years, so whatever
format we choose must still open in ten years, ideally without this app.

The threat this addresses is a **lost device or a copied backup** (a USB stick, a cloud folder, a
storage mailbox from [ADR 0006](0006-primary-and-secondary-instances.md)). It does not protect a
running session, malware running as the person, or the assistant, which reads the data on purpose.
The privacy text says so. The owner confirmed this scope on 2026-12-10.

## Decision

1. **The format is [age](https://c2sp.org/age)** (a published specification with a stock command
   line tool; Debian, Fedora and Homebrew package it). We do not invent a container. The library
   is [typage](https://github.com/FiloSottile/typage) (`age-encryption` on npm, 0.3.1), which is
   pure JavaScript on `@noble/*`. It needs no ChaCha20-Poly1305 or scrypt from gjsify, so the
   missing WebCrypto algorithms do not block it.
2. **An encrypted backup is one file**, `<timestamp>.steuer-backup.tar.age`: the existing backup
   folder as a tar stream, encrypted while it is written. Restore with stock tools is
   `age -d -i identity | tar x`. One file is also the *archive* the owner asked for: it can be
   moved, stored offline or handed to a tax advisor. Unencrypted backups keep today's folder form.
3. **The vault has one age identity, the *archive key*.** Its public half (the *recipient*, an
   `age1…` string) is not secret and is stored in the manifest. **Writing a backup needs only the
   recipient**, so every instance, including a headless one, encrypts backups without holding any
   secret. Only restoring needs the identity.
4. **The person holds the identity in two forms:**
   - a **recovery sheet**: the identity string plus a QR code, printed or saved once at setup;
   - an **identity file encrypted with a passphrase** (age's scrypt recipient), stored next to the
     backups, so the passphrase alone restores on a new machine.

   Whoever copies the backups also copies that file and can guess the passphrase offline, so the
   passphrase carries the whole protection. The app therefore proposes a generated one (six
   words from a word list, about 77 bits) and refuses weak ones it can detect; scrypt stays at
   age's default work factor (point 1 of the order of work).

   UI instances may also keep the identity in the OS keyring (`secret-tool`, Keychain, DPAPI, as
   `app/src/core/secrets/store.ts` already does for other secrets) so a restore needs no typing.
   Losing both the sheet and the passphrase loses the backups; the setup text says so. The
   recipient in the manifest changes only through rotation (point 5), which the audit log records,
   and the settings show its fingerprint, so a swapped recipient does not go unnoticed.
5. **Rotation keeps old backups readable.** A new archive key encrypts new backups; the identity
   file holds the old identities as well (an age identity file may list several).
6. **Post-quantum is the default** (confirmed by the spike, see below). age defines a hybrid
   ML-KEM-768 + X25519 recipient (`age1pq…`), and typage supports it. Backups that sit in
   other people's storage for ten years are the case "store now, decrypt later" is about. The spec
   says not to mix post-quantum and classic recipients in one file, so the vault uses one kind.
   Measured sizes: the secret identity is 77 characters, which fits the recovery sheet and its QR
   code; the public recipient is 1971 characters, which is fine in the manifest but is never shown
   as a QR code or typed.
7. **Device keys are not the archive key.** Keys for the sync channel and for encrypting snapshots
   to one device belong to ADR 0006; a revoked device never had the archive key unless the person
   stored it there.
8. **Live encryption is deferred.** SQLCipher for `ledger.db` is a gjsify core change (the binding
   links plain libsqlite3, `@gjsify/sqlite-native`) and every process (app, CLI, MCP, sync) would
   need the key at start. It is reconsidered after sync. Full-disk encryption is documented as the
   baseline.

## Order of work

1. **Spike** (#290), done 2026-12-10 with typage 0.3.1, `gjs` 1.90.2, Node 24 and `/usr/bin/age`
   1.3.2:
   - Passphrase, X25519 and `age1pq` files open in both directions between typage (Node and GJS)
     and the stock tool. Passphrase-encrypted identity files are written and read by both.
   - 500 MB encrypt plus decrypt through the stream API: about 3.7 s under Node, about 11 s under
     GJS. The in-memory API costs the file's size in RAM, so backups use the stream API.
   - scrypt at age's default work factor (logN 18) takes about 0.9 s under GJS. logN 22 fails in
     both runtimes on `@noble/hashes`' 1 GiB `maxmem` limit, so the app stays at the default.
   - No gjsify core fix was needed. Two integration rules: the GJS entry must `await` its async
     work (an unawaited promise ends the process with exit 0 and no output), and the
     `@gjsify/*` globals packages typage relies on must be real dependencies, because
     `--globals auto` skips uninstalled ones silently.
   - The stock tool asks for a passphrase only on a terminal, which is fine for a manual restore.
   - Tar writer that streams under GJS: written in step 3.
2. **Archive key** — *done 2026-12-10. As built: `steuer init_archive_key` and `rotate_archive_key`; the recipient is in the per-user `settings.json` (`backup.recipient`), not the manifest, because the pre-migration backup runs before the manifest may be read; no audit log exists, so a rotation shows only as the new fingerprint; desktop UI for key setup is a follow-up.* Generation at setup, recovery sheet, passphrase identity file, recipient in the
   manifest, optional keyring copy. A headless instance gets only the recipient, through the
   manifest; the key is made on a device with a UI or by the CLI, which prints the sheet as text.
3. **Encrypted backup** — *done 2026-12-10. As built: a plain folder is staged as `.partial`, tarred through age's stream (own streaming tar writer, `core/archive/tar.ts`) and removed; the pre-migration hook runs the desktop's backup child and waits for it.* (`steuer create_backup --encrypt`, the desktop button, the background
   backup) and `steuer restore_backup`, with a test that decrypts the file with the stock `age`
   tool and one that restores into an empty data directory. Retention counts encrypted files like
   folders.
4. **Privacy and manual text** — *done 2026-12-10, in `docs/app/backup.md`.* what it protects and what not; how to restore without the app.
5. Later: live encryption, after ADR 0006.

## Consequences

- Backups can be written by an unattended server without a secret on that server.
- Existing unencrypted backups stay readable; the person can re-create them encrypted.
- No reset exists: no sheet and no passphrase means no backups.
- A dependency on typage and `@noble/*` (both by authors with a track record in cryptography,
  audited parts per their READMEs *(unverified)*); the stock `age` tool is the escape hatch if the
  library ever disappears.
