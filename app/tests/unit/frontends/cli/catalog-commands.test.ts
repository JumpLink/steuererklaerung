/**
 * The CLI generated from the catalog (issue #304, step 1d-cli): flags from the schemas, `--input`,
 * the exit codes, origin `cli` in the journal, the confirmation and the secrets.
 *
 * Made-up actions and a temp ledger throughout; the runner gets fake terminal dependencies.
 */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import yargs from 'yargs';
import { z } from 'zod';

import { listCommands, migrate, openLedger } from '@steuererklaerung/store';

import { CATALOG, listCatalogActions } from '../../../../src/core/commands/catalog/index.ts';
import { isPersonOnly } from '../../../../src/core/commands/catalog/risks.ts';
import { resetDeviceIdCache } from '../../../../src/core/commands/device.ts';
import { defineAction, type ActionDefinition } from '../../../../src/core/commands/registry.ts';
import { decidedByOf } from '../../../../src/core/commands/decided-by.ts';
import {
    EXIT_DONE,
    EXIT_INVALID,
    EXIT_REFUSED,
    catalogCommandOf,
    catalogCommands,
    catalogHelp,
    catalogNameClashes,
    firstSentence,
    type CliDeps,
} from '../../../../src/frontends/cli/catalog-commands.ts';
import { flagSpecsOf, kindOf, numberFromFlag, yargsOptionOf } from '../../../../src/frontends/cli/catalog-flags.ts';
import { CLI_COMMAND_MODULES } from '../../../../src/frontends/cli/main.ts';

const SECRET = 's3cret-value-1234';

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
    opts: { tty?: boolean; stdin?: string; files?: Record<string, string>; answer?: boolean; secret?: string } = {},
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
            const text = opts.files?.[path];
            if (text === undefined) throw new Error(`No such file: ${path}`);
            return new TextEncoder().encode(text);
        },
        out: (t) => void h.out.push(t),
        err: (t) => void h.err.push(t),
        exit: (c) => void h.codes.push(c),
        run: { dbPath, device: 'device-test', now: () => new Date('2026-12-14T10:00:00.000Z') },
    };
    return h;
}

async function run(action: ActionDefinition, args: string[], h: Harness): Promise<number> {
    await yargs([action.name, ...args])
        .command(catalogCommandOf(action, () => h.deps))
        .exitProcess(false)
        .fail(false)
        .parseAsync();
    return h.codes[0];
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
    await describe('the CLI generated from the catalog', async () => {
        let dir = '';
        let dbPath = '';
        let ran: unknown[] = [];

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'cli-catalog-'));
            dbPath = join(dir, 'ledger.db');
            ran = [];
            resetDeviceIdCache();
        });
        afterEach(() => rmSync(dir, { recursive: true, force: true }));

        const probe = defineAction({
            name: 'probe_write',
            description: 'Echoes its input. Second sentence.',
            schemaVersion: 1,
            effects: 'local',
            input: z.object({
                entityId: z.string().describe('The entity.'),
                year: z.number().describe('The year.'),
                dryRun: z.boolean().optional(),
                kind: z.enum(['a', 'b']).optional(),
                tags: z.array(z.string()).optional(),
                ids: z.array(z.number()).optional(),
                filter: z.object({ min: z.number() }).optional(),
                rows: z.array(z.object({ n: z.number() })).optional(),
                note: z.string().nullable().optional(),
            }),
            run: (input, context) => {
                ran.push(input);
                return { echo: input, by: decidedByOf(context) };
            },
        });

        const probeTerminal = defineAction({
            name: 'probe_terminal',
            description: 'The person decides.',
            schemaVersion: 1,
            effects: 'local',
            input: z.object({ id: z.string() }),
            personOnly: true,
            personOnlyReason: 'An agent could decide its own request.',
            terminalOnly: true,
            run: (input) => ran.push(input),
        });

        const probeRead = defineAction({
            name: 'probe_read',
            description: 'Reads.',
            schemaVersion: 1,
            effects: 'read',
            network: false,
            input: z.object({ year: z.number() }),
            run: (input) => ({ year: input.year }),
        });

        const failing = defineAction({
            name: 'probe_fail',
            description: 'Throws.',
            schemaVersion: 1,
            effects: 'local',
            input: z.object({}),
            run: () => {
                throw new Error('boom');
            },
        });

        const gated = (flag: 'approval' | 'destructive') =>
            defineAction({
                name: `probe_${flag}`,
                description: 'Needs the person.',
                schemaVersion: 1,
                effects: 'local',
                input: z.object({ id: z.string() }),
                ...(flag === 'approval'
                    ? { approval: true, approvalReason: 'It moves money.' }
                    : { destructive: true }),
                run: (input) => {
                    ran.push(input);
                    return { done: true };
                },
            });

        const secretive = defineAction({
            name: 'probe_secret',
            description: 'Takes a PIN.',
            schemaVersion: 1,
            effects: 'local',
            input: z.object({
                entityId: z.string(),
                pin: z.string().describe('The PIN.'),
                filter: z.object({ token: z.string().optional() }).optional(),
            }),
            run: (input) => {
                ran.push(input);
                return { ok: true };
            },
        });

        await it('derives a flag per zod kind, with the field description as help', async () => {
            const specs = Object.fromEntries(flagSpecsOf(probe).map((s) => [s.name, s]));
            expect(specs.entityId.kind.kind).toBe('string');
            expect(specs.year.kind.kind).toBe('number');
            expect(specs.dryRun.kind.kind).toBe('boolean');
            expect(specs.kind.kind).toStrictEqual({ kind: 'enum', choices: ['a', 'b'] });
            expect(specs.tags.kind).toStrictEqual({ kind: 'array', item: 'string' });
            expect(specs.ids.kind).toStrictEqual({ kind: 'array', item: 'number' });
            expect(specs.filter.kind.kind).toBe('json');
            expect(specs.rows.kind.kind).toBe('json');
            expect(specs.entityId.describe).toBe('The entity.');
            expect(specs.entityId.required).toBe(true);
            expect(specs.dryRun.required).toBe(false);
            expect(String(yargsOptionOf(specs.year).describe)).toBe('The year. (number, required)');
            expect(yargsOptionOf(specs.filter).type).toBe('string');
            expect(String(yargsOptionOf(specs.filter).describe)).toContain('JSON');
            expect(kindOf(z.union([z.literal('x'), z.literal('y')])).kind).toBe('enum');
            expect(kindOf(z.string().optional().nullable()).kind).toBe('string');
        });

        await it('reads a number only when it needs no guessing', () => {
            // A bank quote says 4,4 % and 232.000 €: Number() makes NaN of the one and 232 of the other.
            for (const text of ['4,4', '232.000', '1.234.000', '1.234,56', '-12.500', 'vier', '', '1e3', '0x10']) {
                expect(numberFromFlag(text)).toBe(null);
            }
            expect(numberFromFlag('4.4')).toBe(4.4);
            expect(numberFromFlag('232000')).toBe(232000);
            expect(numberFromFlag('-119.5')).toBe(-119.5);
            expect(numberFromFlag('0.125')).toBe(0.125);
            expect(numberFromFlag('1234.500')).toBe(1234.5);
        });

        await it('refuses an ambiguous amount before anything runs, also in a repeated flag', async () => {
            for (const args of [
                ['--year', '2.026'],
                ['--year', '2026', '--ids', '1', '--ids', '2,5'],
                ['--year', '2026', '--year', '2025'],
            ]) {
                const h = harness(dbPath);
                expect(await run(probe, ['--entityId', 'e1', ...args], h)).toBe(EXIT_INVALID);
                expect(h.err.join()).toContain('decimal mark');
            }
            const h = harness(dbPath);
            expect(await run(probe, ['--entityId', 'e1', '--year', '-5', '--ids', '1', '--ids', '2.5'], h)).toBe(
                EXIT_DONE,
            );
            expect(ran).toStrictEqual([{ entityId: 'e1', year: -5, ids: [1, 2.5] }]);
        });

        await it('reads null for a field that takes it, and as text for one that does not', async () => {
            const h = harness(dbPath);
            const args = ['--entityId', 'null', '--year', '2026', '--note', 'null'];
            expect(await run(probe, args, h)).toBe(EXIT_DONE);
            expect(ran).toStrictEqual([{ entityId: 'null', year: 2026, note: null }]);
        });

        await it('turns flags into the input and answers as indented JSON', async () => {
            const h = harness(dbPath);
            const code = await run(
                probe,
                [
                    '--entityId',
                    'e1',
                    '--year',
                    '2026',
                    '--dryRun',
                    '--kind',
                    'b',
                    '--tags',
                    'x',
                    '--tags',
                    'y',
                    '--ids',
                    '1',
                    '--ids',
                    '2',
                    '--filter',
                    '{"min":3}',
                    '--rows',
                    '[{"n":1},{"n":2}]',
                ],
                h,
            );
            expect(code).toBe(0);
            expect(ran[0]).toStrictEqual({
                entityId: 'e1',
                year: 2026,
                dryRun: true,
                kind: 'b',
                tags: ['x', 'y'],
                ids: [1, 2],
                filter: { min: 3 },
                rows: [{ n: 1 }, { n: 2 }],
            });
            expect(h.out.length).toBe(1);
            expect(h.out[0]).toContain('\n  "echo"');
            expect(h.err.length).toBe(0);
        });

        await it('merges --input (JSON, @file, stdin) under the explicit flags', async () => {
            let h = harness(dbPath);
            expect(await run(probe, ['--input', '{"entityId":"a","year":1}', '--year', '2026'], h)).toBe(0);
            expect(ran[0]).toStrictEqual({ entityId: 'a', year: 2026 });

            h = harness(dbPath, { files: { 'in.json': '{"entityId":"f","year":5}' } });
            expect(await run(probe, ['--input', '@in.json'], h)).toBe(0);
            expect(ran[1]).toStrictEqual({ entityId: 'f', year: 5 });

            h = harness(dbPath, { stdin: '{"entityId":"s",\n"year":7}' });
            expect(await run(probe, ['--input', '-', '--entityId', 'flag'], h)).toBe(0);
            expect(ran[2]).toStrictEqual({ entityId: 'flag', year: 7 });
        });

        await it('lets null in through --input, where a flag cannot say it', async () => {
            const h = harness(dbPath);
            expect(await run(probe, ['--input', '{"entityId":"a","year":1,"note":null}'], h)).toBe(0);
            expect((ran[0] as { note: unknown }).note).toBe(null);
        });

        await it('exits 2 for input that does not validate, and runs nothing', async () => {
            const cases: string[][] = [
                ['--entityId', 'e'],
                ['--entityId', 'e', '--year', 'abc'],
                ['--entityId', 'e', '--year', '1', '--kind', 'zzz'],
                ['--entityId', 'e', '--year', '1', '--filter', '{nope'],
                ['--entityId', 'e', '--year', '1', '--nonsense', 'x'],
                ['--input', '[1]'],
                ['--input', 'not json'],
                ['--input', '@missing.json'],
                ['stray', '--entityId', 'e', '--year', '1'],
            ];
            for (const args of cases) {
                const h = harness(dbPath);
                expect(await run(probe, args, h)).toBe(2);
                expect(h.err.length).toBe(1);
                expect(h.out.length).toBe(0);
            }
            expect(ran.length).toBe(0);
            expect(journal(dbPath).length).toBe(0);
        });

        await it('names the field and the reason of a refused input, not the raw schema error', async () => {
            const h = harness(dbPath);
            await run(probe, ['--entityId', 'e', '--year', '1', '--kind', 'zzz'], h);
            expect(h.err[0].startsWith('kind: ')).toBe(true);
        });

        await it('gives a field named version to the action, although the program has a --version', async () => {
            const versioned = defineAction({
                name: 'probe_version',
                description: 'Takes a version.',
                schemaVersion: 1,
                effects: 'read',
                network: false,
                input: z.object({ version: z.string() }),
                run: (input) => input,
            });
            const h = harness(dbPath);
            await yargs(['probe_version', '--version', '9'])
                .command(catalogCommandOf(versioned, () => h.deps))
                .version('1.2.3')
                .strictCommands()
                .exitProcess(false)
                .fail(false)
                .parseAsync();
            expect(h.codes[0]).toBe(EXIT_DONE);
            expect(JSON.parse(h.out[0])).toStrictEqual({ version: '9' });
            // The other names yargs holds are free, or the flag would never reach the action.
            for (const action of listCatalogActions()) {
                const names = Object.keys(action.input.shape);
                expect([action.name, names.includes('help'), names.includes('demo')]).toStrictEqual([
                    action.name,
                    false,
                    false,
                ]);
            }
        });

        await it('exits 1 when the action throws, with the message on stderr', async () => {
            const h = harness(dbPath);
            expect(await run(failing, [], h)).toBe(1);
            expect(h.err).toStrictEqual(['boom']);
            expect(h.out.length).toBe(0);
        });

        await it('leaves exactly one journal row with origin cli for a write, none for a read', async () => {
            const h = harness(dbPath);
            expect(await run(probe, ['--entityId', 'e', '--year', '2026'], h)).toBe(0);
            const rows = journal(dbPath);
            expect(rows.length).toBe(1);
            expect(rows[0].origin).toBe('cli');
            expect(rows[0].action).toBe('probe_write');
            expect(rows[0].status).toBe('accepted');
            expect(JSON.parse(h.out[0]).by).toBe('cli');

            const r = harness(dbPath);
            expect(await run(probeRead, ['--year', '2026'], r)).toBe(0);
            expect(journal(dbPath).length).toBe(1);
        });

        await it('offers every catalog action, person-only ones included, and clashes with no command', async () => {
            const names = CLI_COMMAND_MODULES.flatMap((m) =>
                (Array.isArray(m.command) ? m.command : [m.command ?? '']).map((c) => String(c).split(/\s+/)[0]),
            );
            expect(catalogNameClashes(names)).toStrictEqual([]);
            const offered = new Set(catalogCommands(names).map((c) => String(c.command)));
            expect(offered.size).toBe(listCatalogActions().length);
            const personOnly = listCatalogActions()
                .map((a) => a.name)
                .filter((name) => isPersonOnly(name));
            expect(personOnly.length > 0).toBe(true);
            for (const name of personOnly) expect(offered.has(name)).toBe(true);
        });

        await it('asks for confirmation on approval and destructive actions', async () => {
            for (const flag of ['approval', 'destructive'] as const) {
                const action = gated(flag);
                ran = [];

                // No terminal, no --yes: refused, nothing run, nothing asked.
                let h = harness(dbPath);
                expect(await run(action, ['--id', 'x'], h)).toBe(3);
                expect(ran.length).toBe(0);
                expect(h.prompts.length).toBe(0);

                // A terminal and a no.
                h = harness(dbPath, { tty: true, answer: false });
                expect(await run(action, ['--id', 'x'], h)).toBe(3);
                expect(ran.length).toBe(0);
                expect(h.prompts.length).toBe(1);

                // A terminal and a yes.
                h = harness(dbPath, { tty: true, answer: true });
                expect(await run(action, ['--id', 'x'], h)).toBe(0);
                expect(ran.length).toBe(1);

                // --yes answers it, with or without a terminal.
                h = harness(dbPath);
                expect(await run(action, ['--id', 'x', '--yes'], h)).toBe(0);
                expect(ran.length).toBe(2);
                expect(h.prompts.length).toBe(0);
            }
            // The approval reason is shown to the person.
            const h = harness(dbPath, { tty: true, answer: true });
            await run(gated('approval'), ['--id', 'x'], h);
            expect(h.prompts[0]).toContain('It moves money.');
        });

        await it('runs a terminal-only action on a terminal alone: --yes does not answer it', async () => {
            let h = harness(dbPath);
            expect(await run(probeTerminal, ['--id', 'x'], h)).toBe(EXIT_REFUSED);
            expect(h.err.join()).toContain('--yes does not replace it');
            h = harness(dbPath);
            expect(await run(probeTerminal, ['--id', 'x', '--yes'], h)).not.toBe(EXIT_DONE);
            h = harness(dbPath, { tty: true, answer: false });
            expect(await run(probeTerminal, ['--id', 'x'], h)).toBe(EXIT_REFUSED);
            expect(ran.length).toBe(0);
            h = harness(dbPath, { tty: true, answer: true });
            expect(await run(probeTerminal, ['--id', 'x'], h)).toBe(EXIT_DONE);
            expect(h.prompts[0]).toContain('An agent could decide its own request.');
            expect(ran.length).toBe(1);
            expect(CATALOG.decide_approval_request.terminalOnly).toBe(true);
        });

        await it('asks nothing for an ordinary write', async () => {
            const h = harness(dbPath);
            expect(await run(probe, ['--entityId', 'e', '--year', '1'], h)).toBe(0);
            expect(h.prompts.length).toBe(0);
        });

        await it('never takes a secret as a flag or inside --input', async () => {
            const attempts: string[][] = [
                ['--entityId', 'e', '--pin', SECRET],
                ['--entityId', 'e', '--input', JSON.stringify({ pin: SECRET })],
                ['--input', JSON.stringify({ entityId: 'e', pin: SECRET })],
                ['--entityId', 'e', '--filter', JSON.stringify({ token: SECRET })],
            ];
            for (const args of attempts) {
                const h = harness(dbPath, { tty: true, secret: 'unused' });
                expect(await run(secretive, args, h)).toBe(2);
                expect(h.err.join('\n').includes(SECRET)).toBe(false);
                expect(h.out.length).toBe(0);
            }
            expect(ran.length).toBe(0);
            expect(journal(dbPath).length).toBe(0);
            // The help does not offer it as a flag either.
            expect(flagSpecsOf(secretive).some((s) => s.name === 'pin')).toBe(true);
            const help: string[] = [];
            await yargs([])
                .command(catalogCommandOf(secretive, () => harness(dbPath).deps))
                .exitProcess(false)
                .fail(false)
                .parseAsync(['probe_secret', '--help'], {}, (_e, _a, output) => void help.push(output));
            expect(help.join('\n')).not.toContain('--pin');
            expect(help.join('\n')).toContain('--stdin');
        });

        await it('reads a secret from stdin, or from the terminal without a flag', async () => {
            let h = harness(dbPath, { stdin: `${SECRET}\n` });
            expect(await run(secretive, ['--entityId', 'e', '--stdin', 'pin'], h)).toBe(0);
            expect((ran[0] as { pin: string }).pin).toBe(SECRET);
            expect(h.out.join('\n').includes(SECRET)).toBe(false);

            h = harness(dbPath, { tty: true, secret: SECRET });
            expect(await run(secretive, ['--entityId', 'e'], h)).toBe(0);
            expect((ran[1] as { pin: string }).pin).toBe(SECRET);
            expect(h.prompts).toStrictEqual(['pin: ']);

            // No terminal and no --stdin: a loud error, not a hang.
            h = harness(dbPath);
            expect(await run(secretive, ['--entityId', 'e'], h)).toBe(2);
            expect(ran.length).toBe(2);

            // --stdin names secret fields only, and cannot share stdin with --input -.
            h = harness(dbPath, { stdin: 'x' });
            expect(await run(secretive, ['--entityId', 'e', '--stdin', 'entityId'], h)).toBe(2);
            h = harness(dbPath, { stdin: '{}' });
            expect(await run(secretive, ['--input', '-', '--stdin', 'pin'], h)).toBe(2);
        });

        await it('reads a --stdin secret from the terminal without echo when stdin is a terminal', async () => {
            const h = harness(dbPath, { tty: true, secret: SECRET, stdin: 'never read' });
            expect(await run(secretive, ['--entityId', 'e', '--stdin', 'pin'], h)).toBe(0);
            expect(h.stdinReads).toBe(0);
            expect(h.prompts).toStrictEqual(['pin: ']);
            expect((ran[0] as { pin: string }).pin).toBe(SECRET);
        });

        await it('refuses with exit 3 when the entity has the tax module off, and runs nothing', async () => {
            const taxOnly = defineAction({
                name: 'probe_tax',
                description: 'Needs the tax module.',
                schemaVersion: 1,
                effects: 'local',
                requiresCapability: 'taxFiling',
                input: z.object({ entityId: z.string() }),
                run: (input) => {
                    ran.push(input);
                    return { ok: true };
                },
            });
            const prev = process.env.STEUER_WORKSPACE;
            process.env.STEUER_WORKSPACE = join(dir, 'steuererklaerung.json');
            try {
                writeFileSync(
                    join(dir, 'steuererklaerung.json'),
                    JSON.stringify({
                        version: 1,
                        entities: [
                            { id: 'off', name: 'Off', kind: 'gbr', accounts: [], taxModule: 'none' },
                            { id: 'on', name: 'On', kind: 'gbr', accounts: [] },
                        ],
                    }),
                );
                const h = harness(dbPath);
                expect(await run(taxOnly, ['--entityId', 'off'], h)).toBe(3);
                expect(ran.length).toBe(0);
                expect(h.out.length).toBe(0);
                expect(journal(dbPath).length).toBe(0);
                // The same action for an entity that has the module goes through.
                const ok = harness(dbPath);
                expect(await run(taxOnly, ['--entityId', 'on'], ok)).toBe(0);
                expect(ran.length).toBe(1);
            } finally {
                if (prev === undefined) delete process.env.STEUER_WORKSPACE;
                else process.env.STEUER_WORKSPACE = prev;
            }
        });

        await it('gives a cancellable action the signal of Ctrl-C, beside its input', async () => {
            const seen: unknown[] = [];
            const make = (name: string, cancellable?: boolean) =>
                defineAction({
                    name,
                    description: 'Runs for a while.',
                    schemaVersion: 1,
                    input: z.object({}),
                    effects: 'external',
                    cancellable,
                    run: (input, context) => {
                        seen.push([input, context?.signal instanceof AbortSignal]);
                        return {};
                    },
                });
            expect(await run(make('long_job', true), [], harness(dbPath))).toBe(0);
            expect(await run(make('short_job'), [], harness(dbPath))).toBe(0);
            expect(seen).toStrictEqual([
                [{}, true],
                [{}, false],
            ]);
        });

        await it('keeps the secret out of the journal', async () => {
            const h = harness(dbPath, { stdin: `${SECRET}\n` });
            expect(await run(secretive, ['--entityId', 'e', '--stdin', 'pin'], h)).toBe(0);
            const rows = journal(dbPath);
            expect(rows.length).toBe(1);
            expect(rows[0].origin).toBe('cli');
            expect((rows[0].input as { pin: string }).pin).toBe('[redacted]');
            expect(JSON.stringify(rows).includes(SECRET)).toBe(false);
        });

        await it('groups the help by group, with the first sentence of each description', async () => {
            expect(firstSentence('Does a thing. Then more. Returns { id }.')).toBe('Does a thing.');
            expect(firstSentence('No full stop')).toBe('No full stop');
            const help = catalogHelp();
            const any = listCatalogActions()[0];
            expect(help).toContain(`  ${any.group}`);
            expect(help).toContain(`${any.name}  ${firstSentence(any.description)}`);
        });
    });
};
