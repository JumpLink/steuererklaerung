/**
 * `backup` — create, list and restore local backups (manifest, legacy configs, invoices, transaction
 * store, ledger via a consistent SQLite snapshot), and manage the archive key that encrypts them
 * (ADR 0007). Restoring needs an empty data directory: see `docs/app/backup.md`.
 *
 * Passphrases are read from the terminal (hidden) or from stdin, never from an argument: an
 * argument shows up in the shell history and in `ps`.
 */

import type { CommandModule } from 'yargs';
import { configuredBackupRoot, listBackups, type BackupInfo, type BackupResult } from '../../core/actions/backup.ts';
import { restoreEncryptedBackup, runConfiguredBackup } from '../../core/actions/backup-encrypted.ts';
import { loadIdentities, initArchiveKey, rotateArchiveKey, type KeyResult } from '../../core/archive/key.ts';
import { generatePassphrase } from '../../core/archive/passphrase.ts';
import { renderQrTerminal } from '../../core/lib/sepa-qr.ts';
import { pickArgv, runAndExit } from './output.ts';

function size(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
}

function printCreated(r: BackupResult): void {
    console.log(`${r.encrypted ? 'Verschlüsselte Sicherung' : 'Sicherung'} angelegt: ${r.path}`);
    console.log(
        `  ${r.meta.files.length} Dateien, ${size(r.meta.bytes)}; Datenbanken geprüft: ${r.meta.databases.length}`,
    );
    for (const p of r.removed) console.log(`  ältere Sicherung entfernt: ${p}`);
}

function printList(root: string, list: BackupInfo[]): void {
    if (list.length === 0) {
        console.log(`Keine Sicherungen in ${root}.`);
        return;
    }
    console.log(`Sicherungen in ${root} (neueste zuerst):`);
    for (const b of list) {
        const what = b.encrypted ? 'verschlüsselt' : `${b.files} Dateien`;
        console.log(`  ${b.name}  ${b.reason}  ${what}, ${size(b.bytes)}`);
    }
}

/** One line from the terminal without echo, or from a pipe. */
async function readSecret(prompt: string): Promise<string> {
    const { createInterface } = await import('node:readline');
    process.stderr.write(prompt);
    const stdin = process.stdin as NodeJS.ReadStream & { isTTY?: boolean; setRawMode?: (m: boolean) => void };
    const hide = Boolean(stdin.isTTY && stdin.setRawMode);
    if (hide) stdin.setRawMode?.(true);
    try {
        const rl = createInterface({ input: process.stdin, terminal: hide });
        const line = await new Promise<string>((resolve) => rl.once('line', (l: string) => resolve(l)));
        rl.close();
        return line.replace(/\r?\n$/, '');
    } finally {
        if (hide) stdin.setRawMode?.(false);
        process.stderr.write('\n');
    }
}

/** The passphrase for a NEW identity file: propose six words; the person accepts (Enter) or types their own. */
async function newPassphrase(): Promise<string> {
    const proposal = generatePassphrase();
    console.error('Vorgeschlagene Passphrase (sechs zufällige Wörter, bitte aufschreiben):\n');
    console.error(`    ${proposal}\n`);
    const typed = await readSecret('Enter übernimmt den Vorschlag; oder eine eigene Passphrase eingeben: ');
    return typed === '' ? proposal : typed;
}

async function printSheet(r: KeyResult): Promise<void> {
    console.log('\n=== WIEDERHERSTELLUNGSBLATT — ausdrucken, sicher aufbewahren, nie digital ablegen ===\n');
    console.log('Archivschlüssel (Identität):');
    console.log(`  ${r.identity}\n`);
    console.log(`Empfänger (öffentlich): ${r.recipient}`);
    console.log(`Kennung:                ${r.fingerprint}`);
    console.log(`Schlüsseldatei:         ${r.identityFile}  (mit der Passphrase geschützt)\n`);
    console.log('Ohne Blatt UND Passphrase sind die Sicherungen verloren.');
    try {
        console.log(`\n${await renderQrTerminal(r.identity)}`);
    } catch {
        // The QR code is a convenience; the text above is the sheet.
    }
    if (r.keyring !== undefined) {
        console.log(
            r.keyring
                ? 'Kopie im Schlüsselbund gespeichert.'
                : 'Schlüsselbund nicht verfügbar — keine Kopie gespeichert.',
        );
    }
}

const dirOption = { type: 'string', describe: 'Sicherungsordner (Standard: aus den Einstellungen)' } as const;

export const backupCommand: CommandModule = {
    command: 'backup',
    describe: 'Lokale Sicherungen anlegen, auflisten, wiederherstellen; Archivschlüssel verwalten',
    handler: () => {},
    builder: (yargs) =>
        yargs
            .demandCommand(1, 'Unterkommando wählen: create, list, key, restore')
            .command({
                command: 'create',
                describe: 'Jetzt sichern: Manifest, Alt-Configs, Rechnungen, Buchungsdaten, Ledger',
                builder: (y) =>
                    y
                        .option('dir', {
                            type: 'string',
                            describe: 'Zielordner (Standard: aus den Einstellungen bzw. XDG_DATA_HOME)',
                        })
                        .option('keep', { type: 'number', describe: 'Nur die neuesten N Sicherungen behalten' })
                        .option('encrypt', {
                            type: 'boolean',
                            default: false,
                            describe: 'Verschlüsseln verlangen (scheitert ohne Archivschlüssel)',
                        })
                        .option('json', { type: 'boolean', default: false, describe: 'Rohes JSON ausgeben' }),
                handler: (argv) => {
                    const raw = argv as Record<string, unknown>;
                    const root = pickArgv<string>(raw, 'dir');
                    const keep = pickArgv<number>(raw, 'keep');
                    const encrypt = !!pickArgv<boolean>(raw, 'encrypt');
                    const json = !!pickArgv<boolean>(raw, 'json');
                    runAndExit(() => runConfiguredBackup({ root, keep, encrypt }), json ? {} : { print: printCreated });
                },
            })
            .command({
                command: 'list',
                describe: 'Vorhandene Sicherungen auflisten',
                builder: (y) =>
                    y
                        .option('dir', dirOption)
                        .option('json', { type: 'boolean', default: false, describe: 'Rohes JSON ausgeben' }),
                handler: (argv) => {
                    const raw = argv as Record<string, unknown>;
                    const root = pickArgv<string>(raw, 'dir') ?? configuredBackupRoot();
                    const json = !!pickArgv<boolean>(raw, 'json');
                    runAndExit(async () => listBackups(root), json ? {} : { print: (l) => printList(root, l) });
                },
            })
            .command({
                command: 'key',
                describe: 'Archivschlüssel: init, rotate',
                handler: () => {},
                builder: (k) =>
                    k
                        .demandCommand(1, 'Unterkommando wählen: init, rotate')
                        .command({
                            command: 'init',
                            describe: 'Archivschlüssel anlegen (post-quantum), Wiederherstellungsblatt drucken',
                            builder: (y) =>
                                y.option('dir', dirOption).option('keyring', {
                                    type: 'boolean',
                                    default: false,
                                    describe: 'Zusätzlich eine Kopie im Schlüsselbund ablegen',
                                }),
                            handler: (argv) => {
                                const raw = argv as Record<string, unknown>;
                                const root = pickArgv<string>(raw, 'dir') ?? configuredBackupRoot();
                                const keyring = !!pickArgv<boolean>(raw, 'keyring');
                                runAndExit(
                                    async () => initArchiveKey({ root, passphrase: await newPassphrase(), keyring }),
                                    { print: printSheet },
                                );
                            },
                        })
                        .command({
                            command: 'rotate',
                            describe: 'Neuer Archivschlüssel für neue Sicherungen; alte bleiben lesbar',
                            builder: (y) =>
                                y.option('dir', dirOption).option('keyring', {
                                    type: 'boolean',
                                    default: false,
                                    describe: 'Kopie im Schlüsselbund',
                                }),
                            handler: (argv) => {
                                const raw = argv as Record<string, unknown>;
                                const root = pickArgv<string>(raw, 'dir') ?? configuredBackupRoot();
                                const keyring = !!pickArgv<boolean>(raw, 'keyring');
                                runAndExit(
                                    async () =>
                                        rotateArchiveKey({
                                            root,
                                            passphrase: await readSecret('Passphrase der Schlüsseldatei: '),
                                            keyring,
                                        }),
                                    { print: printSheet },
                                );
                            },
                        }),
            })
            .command({
                command: 'restore <file>',
                describe: 'Verschlüsselte Sicherung in ein LEERES Datenverzeichnis zurückspielen',
                builder: (y) =>
                    y
                        .positional('file', {
                            type: 'string',
                            demandOption: true,
                            describe: '<zeit>.steuer-backup.tar.age',
                        })
                        .option('identity-file', {
                            type: 'string',
                            describe: 'Schlüsseldatei (Klartext oder mit Passphrase)',
                        })
                        .option('keyring', {
                            type: 'boolean',
                            default: false,
                            describe: 'Schlüssel aus dem Schlüsselbund',
                        })
                        .option('data-dir', {
                            type: 'string',
                            describe: 'Ziel (Standard: Ordner des Manifests); muss leer sein',
                        }),
                handler: (argv) => {
                    const raw = argv as Record<string, unknown>;
                    const file = String(pickArgv<string>(raw, 'file'));
                    const identityFile = pickArgv<string>(raw, 'identity-file', 'identityFile');
                    const keyring = !!pickArgv<boolean>(raw, 'keyring');
                    const dataDir = pickArgv<string>(raw, 'data-dir', 'dataDir');
                    runAndExit(
                        async () => {
                            // Ask for the passphrase only when the file turns out to be protected.
                            let passphrase: string | undefined;
                            let identities: string[];
                            try {
                                identities = await loadIdentities({ identityFile, keyring });
                            } catch (err) {
                                if ((err as { detail?: { code?: string } }).detail?.code !== 'backup-passphrase-needed')
                                    throw err;
                                passphrase = await readSecret('Passphrase der Schlüsseldatei: ');
                                identities = await loadIdentities({ identityFile, passphrase, keyring });
                            }
                            return restoreEncryptedBackup({ file, identities, dataDir });
                        },
                        {
                            print: (r) => console.log(`Wiederhergestellt: ${r.files} Dateien nach ${r.dataDir}`),
                        },
                    );
                },
            }),
};
