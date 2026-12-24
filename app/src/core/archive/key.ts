/**
 * The archive key (ADR 0007): one post-quantum age identity whose public half, the recipient,
 * encrypts every backup. The identity itself lives on the recovery sheet and in a
 * passphrase-encrypted file next to the backups; the app keeps only the recipient (settings), so
 * a headless instance can make backups it cannot read.
 *
 * Rotation makes a new identity for new backups and keeps the old ones in the identity file, so
 * every older backup still opens with the one file.
 *
 * There is no audit log in this app for key events (the only log is the assistant's change log,
 * which records assistant writes) — a rotation is visible as the new fingerprint in the settings.
 */

import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { BackupError } from '../actions/backup.ts';
import { loadUserSettings, updateUserSettings } from '../config/user-settings.ts';
import { secretStore, type SecretRef, type SecretStore } from '../secrets/store.ts';
import { decryptTextWithPassphrase, encryptTextWithPassphrase, newHybridIdentity } from './age.ts';
import { weakPassphraseReason } from './passphrase.ts';

export const IDENTITY_FILE_NAME = 'steuer-archive-key.age';
const KEYRING_REF: SecretRef = { service: 'eu.jumplink.steuererklaerung.archive-key', attribute: 'key', id: 'default' };
const AGE_HEADER = 'age-encryption.org/v1';

export function identityFilePath(root: string): string {
    return join(root, IDENTITY_FILE_NAME);
}

/** A short, stable name for a recipient — six bytes of its SHA-256, e.g. `3fa9-01c2-b7de`. */
export function recipientFingerprint(recipient: string): string {
    const hex = createHash('sha256').update(recipient).digest('hex').slice(0, 12);
    return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
}

/** The identities in a plain identity text, newest first as written. */
export function parseIdentities(text: string): string[] {
    return text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.startsWith('AGE-SECRET-KEY-'));
}

function identityText(identities: { identity: string; recipient: string; createdAt: string }[]): string {
    return (
        '# steuer archive key, newest first. Open a backup with: age -d -i <this file, decrypted> <backup> | tar x\n' +
        identities.map((i) => `# created: ${i.createdAt}\n# recipient: ${i.recipient}\n${i.identity}\n`).join('\n')
    );
}

function writePrivate(path: string, data: Uint8Array): void {
    mkdirSync(join(path, '..'), { recursive: true, mode: 0o700 });
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, data, { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, path);
}

function refuseWeak(passphrase: string): void {
    const reason = weakPassphraseReason(passphrase);
    if (reason) throw new BackupError(reason, { code: 'backup-weak-passphrase', params: { reason } });
}

export interface KeyResult {
    /** The new identity — shown once on the recovery sheet. */
    identity: string;
    recipient: string;
    fingerprint: string;
    identityFile: string;
    /** Whether a copy went into the keyring; undefined when none was asked for. */
    keyring?: boolean;
}

interface KeyOptions {
    /** The folder the backups go to — the identity file lies beside them. */
    root: string;
    passphrase: string;
    /** Also keep the identities in the OS keyring. */
    keyring?: boolean;
    secrets?: SecretStore | null;
    now?: Date;
}

function toKeyring(secrets: SecretStore | null | undefined, identities: string[]): boolean {
    const store = secrets === undefined ? secretStore() : secrets;
    return store ? store.set(KEYRING_REF, identities.join('\n'), 'Steuererklärung archive key') : false;
}

/** Make the archive key: set the recipient, write the passphrase-protected identity file. */
export async function initArchiveKey(opts: KeyOptions): Promise<KeyResult> {
    if (loadUserSettings().backup.recipient) {
        throw new BackupError('Es gibt schon einen Archivschlüssel — `rotate_archive_key` erneuert ihn.', {
            code: 'backup-key-exists',
        });
    }
    refuseWeak(opts.passphrase);
    const file = identityFilePath(opts.root);
    if (existsSync(file)) {
        throw new BackupError(`${file} gibt es schon — es wird nicht überschrieben.`, {
            code: 'backup-key-file-exists',
            params: { file },
        });
    }
    const made = await newHybridIdentity();
    const createdAt = (opts.now ?? new Date()).toISOString();
    writePrivate(file, await encryptTextWithPassphrase(identityText([{ ...made, createdAt }]), opts.passphrase));
    updateUserSettings((s) => {
        s.backup.recipient = made.recipient;
    });
    const keyring = opts.keyring ? toKeyring(opts.secrets, [made.identity]) : undefined;
    return { ...made, fingerprint: recipientFingerprint(made.recipient), identityFile: file, keyring };
}

/** Read an identity file, plain or passphrase-encrypted. */
export async function readIdentityFile(path: string, passphrase?: string): Promise<string[]> {
    const bytes = new Uint8Array(readFileSync(path));
    const head = new TextDecoder().decode(bytes.subarray(0, AGE_HEADER.length));
    if (head !== AGE_HEADER) return parseIdentities(new TextDecoder().decode(bytes));
    if (!passphrase) {
        throw new BackupError('Die Schlüsseldatei ist mit einer Passphrase geschützt — sie fehlt.', {
            code: 'backup-passphrase-needed',
        });
    }
    let text: string;
    try {
        text = await decryptTextWithPassphrase(bytes, passphrase);
    } catch {
        throw new BackupError('Die Passphrase passt nicht zur Schlüsseldatei.', { code: 'backup-passphrase-wrong' });
    }
    return parseIdentities(text);
}

export function keyringIdentities(secrets: SecretStore | null | undefined = secretStore()): string[] {
    return parseIdentities(secrets?.get(KEYRING_REF) ?? '');
}

/** A new archive key for new backups; the old identities stay in the file. */
export async function rotateArchiveKey(opts: KeyOptions & { newPassphrase?: string }): Promise<KeyResult> {
    if (!loadUserSettings().backup.recipient) {
        throw new BackupError('Es gibt noch keinen Archivschlüssel — `init_archive_key` legt ihn an.', {
            code: 'backup-no-recipient',
        });
    }
    const next = opts.newPassphrase ?? opts.passphrase;
    refuseWeak(next);
    const file = identityFilePath(opts.root);
    const old = await readIdentityFile(file, opts.passphrase);
    const made = await newHybridIdentity();
    const createdAt = (opts.now ?? new Date()).toISOString();
    // The old entries keep their recipient and date only as far as the file knew them; a plain list is enough to decrypt.
    const text = identityText([{ ...made, createdAt }]) + '\n' + old.map((i) => `# older identity\n${i}\n`).join('\n');
    writePrivate(file, await encryptTextWithPassphrase(text, next));
    updateUserSettings((s) => {
        s.backup.recipient = made.recipient;
    });
    const store = opts.secrets === undefined ? secretStore() : opts.secrets;
    const had = keyringIdentities(store).length > 0;
    const keyring = opts.keyring || had ? toKeyring(store, [made.identity, ...old]) : undefined;
    return { ...made, fingerprint: recipientFingerprint(made.recipient), identityFile: file, keyring };
}

export interface IdentitySource {
    identityFile?: string;
    passphrase?: string;
    keyring?: boolean;
    secrets?: SecretStore | null;
}

/** The identities a restore may try: from a file (plain or passphrase-protected) and/or the keyring. */
export async function loadIdentities(src: IdentitySource): Promise<string[]> {
    const out: string[] = [];
    if (src.identityFile) out.push(...(await readIdentityFile(src.identityFile, src.passphrase)));
    if (src.keyring) out.push(...keyringIdentities(src.secrets));
    if (out.length === 0) {
        throw new BackupError('Kein Schlüssel angegeben: --identity-file oder --keyring.', {
            code: 'backup-identity-missing',
        });
    }
    return out;
}
