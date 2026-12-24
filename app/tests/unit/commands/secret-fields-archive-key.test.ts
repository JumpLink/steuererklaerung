/**
 * The archive key's own secrets: the passphrase and the identities (PR 2, the audit fix).
 *
 * The ONE rule in `core/commands/secret-fields.ts` decides three things at once, and they must
 * never drift apart:
 *
 *   1. what the journal REDACTS — the identities are the age secret keys themselves
 *      (`AGE-SECRET-KEY-…`); a journal row that holds them holds the key to every backup, and the
 *      journal goes into every backup and to the secondaries;
 *   2. what the CLI never turns into a FLAG — a passphrase or an identity on the command line
 *      lands in the shell history and in `ps`;
 *   3. which actions an AGENT may not call — the secret would travel through the model provider.
 *
 * This file proves the rule for the three actions that carry those fields, and it proves the two
 * things the rule buys: the journal row holds neither value, and the CLI refuses the flags.
 *
 * Everything runs on temp folders: a temp manifest, a temp ledger, a temp settings file. The
 * person's own config is never read, the keyring is never touched and nothing leaves the machine.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import yargs from 'yargs';

import { listCommands, migrate, openLedger } from '@steuererklaerung/store';

import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import { clearActions } from '../../../src/core/commands/registry.ts';
import { resetDeviceIdCache } from '../../../src/core/commands/device.ts';
import { clearCatalogToolTiers } from '../../../src/core/actions/assistant/write-tiers.ts';
import { runAction } from '../../../src/core/commands/catalog/run.ts';
import { secretFieldsOf } from '../../../src/core/commands/catalog/risks.ts';
import { SECRET_FIELD } from '../../../src/core/commands/secret-fields.ts';
import { mayBeGenerated } from '../../../src/frontends/mcp/catalog-tools.ts';
import {
    catalogCommandOf,
    type CliDeps,
    EXIT_INVALID,
    EXIT_REFUSED,
} from '../../../src/frontends/cli/catalog-commands.ts';
import { writeManifestFixture } from '../../helpers/manifest-fixture.ts';

/** Where a write runs: the temp ledger of this test, as the CLI would. */
const RUN = { origin: 'cli' as const };

/** The journal's rows, read straight from the ledger. */
function readJournal(dbPath: string) {
    const db = openLedger(dbPath);
    try {
        migrate(db);
        return listCommands(db, { limit: 100 });
    } catch {
        return [];
    } finally {
        db.close();
    }
}

/** The input of the journal's rows, as the text the ledger holds. */
function journalInputText(dbPath: string): string {
    return readJournal(dbPath)
        .map((row) => JSON.stringify(row.input ?? {}))
        .join('\n');
}

interface Harness {
    deps: CliDeps;
    out: string[];
    err: string[];
    codes: number[];
    stdinReads: number;
    secretPrompts: number;
}

function harness(dbPath: string, opts: { tty?: boolean; stdin?: string; secret?: string } = {}): Harness {
    const h: Harness = {
        out: [],
        err: [],
        codes: [],
        stdinReads: 0,
        secretPrompts: 0,
        deps: undefined as unknown as CliDeps,
    };
    h.deps = {
        isTTY: opts.tty ?? false,
        readStdin: async () => {
            h.stdinReads += 1;
            return opts.stdin ?? '';
        },
        readSecret: async () => {
            h.secretPrompts += 1;
            return opts.secret ?? '';
        },
        confirm: async () => true,
        readFile: (path) => {
            throw new Error(`No such file: ${path}`);
        },
        out: (t) => void h.out.push(t),
        err: (t) => void h.err.push(t),
        exit: (c) => void h.codes.push(c),
        run: { dbPath, device: 'device-test', now: () => new Date('2026-12-18T10:00:00.000Z') },
    };
    return h;
}

async function run(name: string, args: string[], h: Harness): Promise<number> {
    const action = CATALOG[name];
    await yargs([name, ...args])
        .command(catalogCommandOf(action, () => h.deps))
        .exitProcess(false)
        .fail(false)
        .parseAsync();
    return h.codes[0] ?? 0;
}

/** The passphrase the archive key needs — long enough and varied enough to be accepted. */
const GOOD_PASSPHRASE = 'a-long-enough-passphrase';
/** An age identity, as the identity file writes it. */
const IDENTITY = 'AGE-SECRET-KEY-1TESTTESTTESTTESTTESTTESTTESTTESTTESTTESTTESTTEST';

export default async () => {
    await describe('the archive key secrets: the passphrase and the identities', async () => {
        let dir = '';
        let dbPath = '';
        let manifestDir = '';
        let previousWorkspace: string | undefined;
        let previousDataDir: string | undefined;
        let previousLedger: string | undefined;

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'secret-fields-archive-'));
            dbPath = join(dir, 'ledger.db');
            resetDeviceIdCache();
            clearActions();
            clearCatalogToolTiers();
            previousWorkspace = process.env.STEUER_WORKSPACE;
            previousDataDir = process.env.TRANSACTIONS_DATA_DIR;
            previousLedger = process.env.LEDGER_DB_PATH;
            process.env.TRANSACTIONS_DATA_DIR = join(dir, 'transactions-data');
            process.env.LEDGER_DB_PATH = dbPath;
            // The settings hold the archive recipient — they must be the temp ones, never the
            // person's own.
            vi.stubEnv('XDG_CONFIG_HOME', join(dir, 'xdg-config'));
            vi.stubEnv('XDG_DATA_HOME', join(dir, 'xdg-data'));
            const made = writeManifestFixture({
                entities: [{ id: 'e', name: 'Test', kind: 'gbr', accounts: ['camt:*'] }],
                paperless: { document_type_ids: { incoming_invoice: 1, outgoing_invoice: 2 } },
            });
            manifestDir = made.dir;
            process.env.STEUER_WORKSPACE = made.path;
        });

        afterEach(() => {
            vi.unstubAllEnvs();
            if (previousWorkspace === undefined) delete process.env.STEUER_WORKSPACE;
            else process.env.STEUER_WORKSPACE = previousWorkspace;
            if (previousDataDir === undefined) delete process.env.TRANSACTIONS_DATA_DIR;
            else process.env.TRANSACTIONS_DATA_DIR = previousDataDir;
            if (previousLedger === undefined) delete process.env.LEDGER_DB_PATH;
            else process.env.LEDGER_DB_PATH = previousLedger;
            rmSync(dir, { recursive: true, force: true });
            if (manifestDir) rmSync(manifestDir, { recursive: true, force: true });
            clearActions();
            clearCatalogToolTiers();
        });

        // ── The ONE rule names the fields ───────────────────────────────────────────────────────

        await it('names the passphrase and the identities as secret fields', async () => {
            // The rule itself: the two field names are secret names, whatever the action.
            expect(SECRET_FIELD.test('passphrase')).toBe(true);
            expect(SECRET_FIELD.test('identities')).toBe(true);
            // And the fields the actions actually carry.
            expect(secretFieldsOf('init_archive_key')).toContain('passphrase');
            expect(secretFieldsOf('rotate_archive_key')).toContain('passphrase');
            expect(secretFieldsOf('restore_backup')).toContain('passphrase');
            expect(secretFieldsOf('restore_backup')).toContain('identities');
        });

        await it('keeps the agent gate unchanged: the three actions are person-only anyway', async () => {
            // The secret rule's other half: an action with a secret in its input is never offered
            // to an agent. The three actions were ALREADY withheld (they are person-only), so
            // widening the rule takes no tool away from anybody.
            expect(mayBeGenerated('init_archive_key')).toBe(false);
            expect(mayBeGenerated('rotate_archive_key')).toBe(false);
            expect(mayBeGenerated('restore_backup')).toBe(false);
        });

        // ── The journal row holds neither value ─────────────────────────────────────────────────

        await it('keeps the passphrase and the identities out of the journal row of a restore', async () => {
            // The restore fails (there is no archive) — but the journal row was written first, and
            // it must not hold the passphrase or the identity.
            const failed = await runAction(
                'restore_backup',
                {
                    file: join(dir, 'does-not-exist.tar.age'),
                    identities: [IDENTITY],
                    passphrase: GOOD_PASSPHRASE,
                },
                { ...RUN, dbPath, device: 'device-test', now: () => new Date('2026-12-18T10:00:00.000Z') },
            ).catch((err: unknown) => err);
            expect(failed).toBeTruthy();

            const rows = readJournal(dbPath);
            expect(rows.length).toBe(1);
            const text = JSON.stringify(rows[0]?.input ?? {});
            // …and it holds neither the passphrase nor the identity.
            expect(text).not.toContain(GOOD_PASSPHRASE);
            expect(text).not.toContain(IDENTITY);
            expect(text).not.toContain('AGE-SECRET-KEY');
            // The fields are there, but redacted.
            expect(text).toContain('passphrase');
            expect(text).toContain('identities');
        });

        await it('keeps the passphrase out of the journal row of a created archive key', async () => {
            // The archive key really is created on a temp folder — a real passphrase goes in.
            const answer = (await runAction(
                'init_archive_key',
                { dir: join(dir, 'backups'), passphrase: GOOD_PASSPHRASE },
                { ...RUN, dbPath, device: 'device-test', now: () => new Date('2026-12-18T10:00:00.000Z') },
            )) as { identity: string; identityFile: string };
            expect(answer.identity.length).toBeGreaterThan(0);

            const rows = readJournal(dbPath);
            expect(rows.length).toBe(1);
            const text = JSON.stringify(rows[0]?.input ?? {});
            expect(text).not.toContain(GOOD_PASSPHRASE);
            // And the identity the answer carried is not in the row either (the journalAnswer).
            expect(text).not.toContain(answer.identity);
            // The key derivation is meant to be slow, and on a busy machine it is slower still.
        }, 30_000);

        await it('keeps the passphrase out of the journal row of a rotated archive key', async () => {
            // The rotation fails (there is no archive key yet) — the journal row is written first,
            // and it must not hold the passphrase.
            const failed = await runAction(
                'rotate_archive_key',
                { dir: join(dir, 'backups'), passphrase: GOOD_PASSPHRASE },
                { ...RUN, dbPath, device: 'device-test', now: () => new Date('2026-12-18T10:00:00.000Z') },
            ).catch((err: unknown) => err);
            expect(failed).toBeTruthy();

            const rows = readJournal(dbPath);
            expect(rows.length).toBe(1);
            const text = JSON.stringify(rows[0]?.input ?? {});
            expect(text).not.toContain(GOOD_PASSPHRASE);
        });

        // ── The CLI never turns them into a flag ────────────────────────────────────────────────

        await it('refuses --passphrase and --identities as flags, with exit 2', async () => {
            for (const name of ['init_archive_key', 'rotate_archive_key', 'restore_backup']) {
                const h = harness(dbPath);
                const code = await run(name, ['--passphrase', GOOD_PASSPHRASE], h);
                expect(code).toBe(EXIT_INVALID);
                expect(h.err.join('\n')).toContain('passphrase');
                // Nothing ran: no journal row.
                expect(readJournal(dbPath).length).toBe(0);
            }

            // `identities` is an array — a flag for it would be a list on the command line.
            const h = harness(dbPath);
            const code = await run('restore_backup', ['--identities', IDENTITY], h);
            expect(code).toBe(EXIT_INVALID);
            expect(h.err.join('\n')).toContain('identities');
            expect(readJournal(dbPath).length).toBe(0);
        });

        await it('refuses a passphrase or an identity inside --input, with exit 2', async () => {
            // The JSON path is the same leak: the whole JSON lands in the shell history.
            const h = harness(dbPath, {
                stdin: JSON.stringify({
                    file: join(dir, 'x.tar.age'),
                    identities: [IDENTITY],
                    passphrase: GOOD_PASSPHRASE,
                }),
            });
            const code = await run('restore_backup', ['--input', '-'], h);
            expect(code).toBe(EXIT_INVALID);
            // The refusal names the field and the way — and never the value.
            expect(h.err.join('\n')).toContain('identities');
            expect(h.err.join('\n')).not.toContain(GOOD_PASSPHRASE);
            expect(h.err.join('\n')).not.toContain(IDENTITY);
            expect(readJournal(dbPath).length).toBe(0);
        });

        // ── --stdin carries the identities as the array ─────────────────────────────────────────

        await it('reads the identities from --stdin as the array, one per line', async () => {
            // The identity FILE's own format: one identity per line, the comments and the empty
            // lines skipped. The person can pipe the very file they keep next to the backups.
            const stdin = ['# steuer archive key, newest first.', '', `  ${IDENTITY}  `, '# a comment', ''].join('\n');
            const h = harness(dbPath, { stdin });
            const code = await run('restore_backup', ['--file', join(dir, 'x.tar.age'), '--stdin', 'identities'], h);
            // The restore fails (no archive) — but the identities were read and handed over.
            expect(code).not.toBe(EXIT_INVALID);
            expect(h.stdinReads).toBe(1);

            // The journal row holds the field, but not the identity.
            const text = journalInputText(dbPath);
            expect(text).not.toContain(IDENTITY);
            expect(text).not.toContain('AGE-SECRET-KEY');
        });

        await it('takes the identities from --stdin as the array, skipping the comments', async () => {
            // Two identities, a comment and an empty line between them.
            const other = `${IDENTITY}2`;
            const stdin = ['# created: 2026-12-18', IDENTITY, '', '# another comment', other].join('\n');
            const h = harness(dbPath, { stdin });
            const code = await run('restore_backup', ['--file', join(dir, 'x.tar.age'), '--stdin', 'identities'], h);
            expect(code).not.toBe(EXIT_INVALID);

            const text = journalInputText(dbPath);
            expect(text).not.toContain(IDENTITY);
            expect(text).not.toContain(other);
        });

        await it('refuses --stdin identities when standard input holds no identity', async () => {
            const h = harness(dbPath, { stdin: '# only a comment\n\n' });
            const code = await run('restore_backup', ['--file', join(dir, 'x.tar.age'), '--stdin', 'identities'], h);
            expect(code).toBe(EXIT_INVALID);
            expect(readJournal(dbPath).length).toBe(0);
        });

        await it('names the array field last in --stdin, or refuses', async () => {
            // The array takes the REST of standard input — so it must come last.
            const h = harness(dbPath, { stdin: `${IDENTITY}\n${GOOD_PASSPHRASE}\n` });
            const code = await run(
                'restore_backup',
                ['--file', join(dir, 'x.tar.age'), '--stdin', 'identities', 'passphrase'],
                h,
            );
            expect(code).toBe(EXIT_INVALID);
            expect(h.err.join('\n')).toContain('last');
            expect(readJournal(dbPath).length).toBe(0);
        });

        await it('takes the passphrase from the terminal alone, not from a pipe', async () => {
            const args = ['--dir', join(dir, 'backups'), '--stdin', 'passphrase'];
            // A pipe could be an agent that swaps the key of the new backups.
            const piped = harness(dbPath, { stdin: `${GOOD_PASSPHRASE}\n` });
            expect(await run('rotate_archive_key', args, piped)).toBe(EXIT_REFUSED);
            expect(piped.stdinReads).toBe(0);
            // The rotation fails (no archive key), but the passphrase was asked for, not refused.
            const typed = harness(dbPath, { tty: true, secret: GOOD_PASSPHRASE });
            const code = await run('rotate_archive_key', args, typed);
            expect([EXIT_INVALID, EXIT_REFUSED].includes(code)).toBe(false);
            expect(typed.secretPrompts).toBe(1);
            const text = journalInputText(dbPath);
            expect(text).not.toContain(GOOD_PASSPHRASE);
        });
    });
};
