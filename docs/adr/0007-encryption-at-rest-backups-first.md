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
copy, lock, retention) copies the ledger, the transaction store and downloaded invoices in the
clear. The same key hierarchy must later protect snapshots in transit and in a storage mailbox
([ADR 0006](0006-primary-and-secondary-instances.md)).

The threat this addresses is a **lost device or a copied backup**. It does not protect a running
session, malware running as the person, or the assistant, which reads the data on purpose. The
privacy text says so.

## Decision

1. **Backups are encrypted in the [age](https://github.com/C2SP/C2SP/blob/main/age.md) format**,
   as a published specification, so a person can decrypt with the stock `age` tool without this
   app. We do not invent a container. Passphrase mode uses scrypt, so WebCrypto's missing Argon2
   does not matter here.
2. **One random vault key** (32 bytes) protects the vault. It is wrapped by a passphrase and by a
   printable **recovery key**. Without one of the two the data is gone; the first-run text says so.
   A device receives the wrapped key at pairing; revoking a device means a new key epoch, and a
   revoked device keeps what it already had.
3. **Key storage** per platform: the OS keyring where one exists (libsecret, the Flatpak Secret
   portal, Keychain, DPAPI, Android Keystore). **Headless** instances read the key from a file
   named by `STEUER_KEY_FILE` (mode 0600, systemd credentials or a container secret where
   available), outside the data directory and excluded from backups. The key is never an
   environment value, because those show up in `/proc`, in logs and in child processes such as the
   MCP server and the assistant. The privacy text states that such a server can read its own data.
4. **Live encryption is deferred.** SQLCipher for `ledger.db` is a gjsify core change (a SQLCipher
   build of the SQLite binding) and every process (app, CLI, MCP) would need the key. It follows
   once the sync key design is settled. Full-disk encryption is documented as the baseline.
5. **Library:** [typage](https://github.com/FiloSottile/typage) is the candidate for age under
   GJS. Whether it runs there is checked in a spike before anything else is built on it; if it
   does not, the fix is in gjsify or a native age binding.

## Order of work

1. **Spike:** age encrypt and decrypt (passphrase and recipient) under GJS and Node, with demo data
   and a measurement of time and memory for a realistic ledger size.
2. **Vault key, passphrase and recovery key**, key storage per platform, `STEUER_KEY_FILE`.
3. **Encrypted backup** (`steuer backup create` and the desktop button) with a restore command and a
   test that decrypts with the stock `age` tool.
4. **Privacy and manual text.**
5. Later: encrypted snapshots for sync, then live encryption.

## Consequences

- Existing unencrypted backups stay readable; the person can re-encrypt them.
- Losing both passphrase and recovery key loses the data; there is no reset.
- The headless key file is a deliberate trade-off against unattended start.
