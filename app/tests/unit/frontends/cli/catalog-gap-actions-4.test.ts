/**
 * The generated `steuer <action>` commands of the last exempt CLI rows (ADR 0006 step 2d, PR 2).
 *
 * The catalog actions exist; this file shows that the CLI the catalog GENERATES runs them the way
 * the German command did — and the way the catalog's own rules demand:
 *
 *   - the flags come from the schemas, so a field is reachable as a flag (and only a NON-secret
 *     one: a secret in the shell history is a leak);
 *   - a secret comes from `--stdin <field>` or from the terminal without echo — never from a flag;
 *   - an action that needs the person's approval asks y/N; `--yes` answers it; without a
 *     terminal and without `--yes` the command REFUSES (exit 3) and nothing runs.
 *
 * The ERiC and the keyring are faked; the ledger is a temp file; nothing leaves the machine.
 */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import yargs from 'yargs';

import { listCommands, migrate, openLedger } from '@steuererklaerung/store';

import { CATALOG } from '../../../../src/core/commands/catalog/index.ts';
import { clearActions } from '../../../../src/core/commands/registry.ts';
import { resetDeviceIdCache } from '../../../../src/core/commands/device.ts';
import { clearCatalogToolTiers } from '../../../../src/core/actions/assistant/write-tiers.ts';
import {
    catalogCommandOf,
    type CliDeps,
    EXIT_DONE,
    EXIT_FAILED,
    EXIT_INVALID,
    EXIT_REFUSED,
} from '../../../../src/frontends/cli/catalog-commands.ts';
import { writeManifestFixture } from '../../../helpers/manifest-fixture.ts';

interface Harness {
    deps: CliDeps;
    out: string[];
    err: string[];
    codes: number[];
    prompts: string[];
    stdinReads: number;
}

function harness(
    dbPath: string,
    opts: { tty?: boolean; stdin?: string; answer?: boolean; secret?: string } = {},
): Harness {
    const h: Harness = {
        out: [],
        err: [],
        codes: [],
        prompts: [],
        stdinReads: 0,
        deps: undefined as unknown as CliDeps,
    };
    h.deps = {
        isTTY: opts.tty ?? false,
        readStdin: async () => {
            h.stdinReads += 1;
            return opts.stdin ?? '';
        },
        readSecret: async (prompt) => {
            h.prompts.push(prompt);
            return opts.secret ?? '';
        },
        confirm: async (prompt) => {
            h.prompts.push(prompt);
            return opts.answer ?? false;
        },
        readFile: (path) => {
            throw new Error(`No such file: ${path}`);
        },
        out: (t) => void h.out.push(t),
        err: (t) => void h.err.push(t),
        exit: (c) => void h.codes.push(c),
        run: { dbPath, device: 'device-test', now: () => new Date('2026-12-14T10:00:00.000Z') },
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
    return h.codes[0];
}

/** The help of one command, as yargs renders it. */
async function helpOf(name: string): Promise<string> {
    const lines: string[] = [];
    await yargs([])
        .command(catalogCommandOf(CATALOG[name], () => harness('/tmp/unused.db').deps))
        .exitProcess(false)
        .fail(false)
        .parseAsync([name, '--help'], {}, (_e, _a, output) => void lines.push(output));
    return lines.join('\n');
}

function journal(dbPath: string) {
    const db = openLedger(dbPath);
    try {
        migrate(db);
        return listCommands(db, { limit: 100 });
    } finally {
        db.close();
    }
}

export default async () => {
    await describe('the CLI generated from the catalog, for the last exempt rows', async () => {
        let dir = '';
        let dbPath = '';
        let previousWorkspace: string | undefined;

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'cli-gap-actions-4-'));
            dbPath = join(dir, 'ledger.db');
            resetDeviceIdCache();
            clearActions();
            clearCatalogToolTiers();
            // The actions read the workspace: a manifest of the test's own, never the person's.
            previousWorkspace = process.env.STEUER_WORKSPACE;
            const made = writeManifestFixture({
                entities: [
                    {
                        id: 'e',
                        name: 'Test',
                        // The tax-office query needs an ELSTER config with a certificate.
                        elster: {
                            tax_number: '9198081508152',
                            period: { year: 2025, quarter: 1 },
                            keystore_path: '/tmp/does-not-exist.p12',
                        },
                    },
                ],
                // A Paperless section with ids but no payment-status field: the Fristen list needs
                // the config, and without that field there is nothing open — no server is asked.
                paperless: { document_type_ids: { incoming_invoice: 1, outgoing_invoice: 2 } },
            });
            process.env.STEUER_WORKSPACE = made.path;
        });
        afterEach(() => {
            rmSync(dir, { recursive: true, force: true });
            clearActions();
            clearCatalogToolTiers();
            if (previousWorkspace === undefined) delete process.env.STEUER_WORKSPACE;
            else process.env.STEUER_WORKSPACE = previousWorkspace;
        });

        // ── The flags come from the schemas ────────────────────────────────────────────────────

        await it('gives every field of the new actions a flag', async () => {
            // The German commands had flags; the generated command has them too — derived from
            // the schema, so they cannot drift from the action.
            const help = await helpOf('write_deadlines_ics');
            expect(help).toContain('--out');
            expect(help).toContain('--yes');
            // A field the action has is a flag — here the optional ones of the reminder.
            const reminder = await helpOf('notify_recurring_invoices');
            expect(reminder).toContain('--entityId');
            expect(reminder).toContain('--printOnly');
        });

        await it('never gives a secret a flag', async () => {
            // The PIN would land in the shell history and in `ps`. It comes from --stdin or from
            // the terminal — never from the command line.
            const help = await helpOf('query_tax_account');
            expect(help).not.toContain('--pin');
            expect(help).toContain('--stdin');
        });

        // ── The approval-gated actions ────────────────────────────────────────────────────────

        for (const name of ['write_deadlines_ics', 'write_recurring_invoices_ics']) {
            await it(`asks the person before ${name} runs, and refuses without a terminal`, async () => {
                // No terminal, no --yes: REFUSED, nothing run, nothing asked.
                let h = harness(dbPath);
                expect(await run(name, ['--out', join(dir, 'x.ics')], h)).toBe(EXIT_REFUSED);
                expect(h.prompts.length).toBe(0);
                expect(journal(dbPath).length).toBe(0);
                expect(h.prompts.length).toBe(0);
                expect(journal(dbPath).length).toBe(0);

                // A terminal and "no": refused, nothing run, and the person WAS asked.
                h = harness(dbPath, { tty: true, answer: false });
                expect(await run(name, ['--out', join(dir, 'x.ics')], h)).toBe(EXIT_REFUSED);
                expect(h.prompts.length).toBeGreaterThan(0);
                expect(journal(dbPath).length).toBe(0);

                // A terminal and "yes": it runs and leaves its journal row.
                h = harness(dbPath, { tty: true, answer: true });
                expect(await run(name, ['--out', join(dir, 'ok.ics')], h)).toBe(EXIT_DONE);
                expect(h.err.join('\n')).toBe('');
                expect(journal(dbPath).length).toBe(1);
                expect(journal(dbPath).length).toBe(1);            });
        }

        await it('answers the approval with --yes, with or without a terminal', async () => {
            const h = harness(dbPath);
            expect(await run('write_deadlines_ics', ['--out', join(dir, 'yes.ics'), '--yes'], h)).toBe(
                EXIT_DONE,
            );
            expect(h.prompts.length).toBe(0);
            expect(journal(dbPath).length).toBe(1);
        });

        // ── The secret comes from stdin, not from a flag ──────────────────────────────────────

        await it('reads the PIN from --stdin and never from a flag', async () => {
            // The generated command knows that `pin` is a secret: it reads it from standard input
            // (or from the terminal without echo) and never from a flag.
            const h = harness(dbPath, { stdin: '123456\n' });
            const code = await run('query_tax_account', ['--entity', 'nonexistent', '--stdin', 'pin'], h);
            // The action itself needs an ELSTER config, so the command fails — but it fails AFTER
            // the secret was read and NOT because the secret was missing.
            expect(code).toBe(EXIT_FAILED);
            expect(h.stdinReads).toBe(1);
            // The PIN is not in the shell history, because there is no flag for it.
            expect(h.out.join('\n')).not.toContain('123456');
            expect(h.err.join('\n')).not.toContain('123456');
        });

        await it('passes the PIN the person gave on stdin to the action', async () => {
            // The CLI is the person's way in: the PIN comes from the terminal without echo or over
            // --stdin, and reaches the action. The ERiC is faked, so nothing is sent.
            const { ericDeps } = await import('../../../../src/core/commands/catalog/gap-actions-4.ts');
            const previous = { ...ericDeps };
            const sent: unknown[] = [];
            ericDeps.account = async () => ({
                validateXml: () => ({ returnCode: 0 }),
                sendXml: (...args: unknown[]) => {
                    sent.push(args);
                    return { ok: true, returnCode: 0, serverantwortXml: '<KeinDaten/>' };
                },
            });
            try {
                const h = harness(dbPath, { stdin: '123456\n' });
                const code = await run('query_tax_account', ['--entity', 'e', '--stdin', 'pin'], h);
                expect(code).toBe(EXIT_DONE);
                expect(h.stdinReads).toBe(1);
                // The PIN reached the ERiC call — out of standard input, out of the shell history.
                expect(sent.length).toBe(1);
                const options = (sent[0] as unknown[])[2] as { pin: string };
                expect(options.pin).toBe('123456');
                // And it is nowhere in the output.
                expect(h.out.join('\n')).not.toContain('123456');
                expect(h.err.join('\n')).not.toContain('123456');
            } finally {
                Object.assign(ericDeps, previous);
            }
        });

        await it('refuses a secret that is passed through --input', async () => {
            // A secret in --input would land in the shell history too — so the command refuses it
            // and names the way to pass it.
            const h = harness(dbPath, { stdin: '{"entity":"x","pin":"123456"}' });
            const code = await run('query_tax_account', ['--input', '-'], h);
            expect(code).toBe(EXIT_INVALID);
            expect(h.err.join('\n')).toContain('--stdin');
            expect(h.err.join('\n')).not.toContain('123456');
        });

        await it('refuses --stdin for a field that is not a secret', async () => {
            const h = harness(dbPath, { stdin: 'x' });
            const code = await run('query_tax_account', ['--entity', 'x', '--stdin', 'entity'], h);
            expect(code).toBe(EXIT_INVALID);
        });

        await it('refuses a flag the action does not have', async () => {
            const h = harness(dbPath);
            const code = await run('query_tax_account', ['--entity', 'x', '--nonsense', '1'], h);
            expect(code).toBe(EXIT_INVALID);
        });
    });
};
