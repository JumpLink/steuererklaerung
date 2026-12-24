/**
 * One yargs command per catalog action (issue #304, step 1d-cli).
 *
 * `steuer <action_name> --field value` runs the action through `runAction(name, input, { origin:
 * 'cli' })` — the same path the desktop takes — so a CLI write leaves one journal row and a read
 * leaves none. The command's flags are the action's input fields (see `catalog-flags.ts`).
 *
 * ## The person at the terminal
 *
 * The CLI is the person, not an agent. So there is no approval queue here, and a `personOnly`
 * action is offered like any other. What stands in for the queue:
 *
 *   - an action with `approval` or `destructive` asks y/N on a terminal; `--yes` answers it; with
 *     no terminal and no `--yes` the call is refused (exit 3) and nothing runs;
 *   - an action with `terminalOnly` asks the same, and `--yes` does not answer it;
 *   - a secret field (`secretFieldsOfAction`) is never a flag — a flag lands in the shell history
 *     and in `ps`. It is read from the terminal without echo, or from stdin with `--stdin <field>`.
 *     It is also refused inside `--input` and inside a JSON flag (exit 2). The journal redacts it
 *     (`redactSecrets`) like it does for every other origin.
 *
 * ## Exit codes
 *
 *   0 done · 1 the action failed · 2 the input did not validate · 3 refused (a capability, the
 *   confirmation).
 */

import { readFileSync } from 'node:fs';

import type { CommandModule } from 'yargs';
import type { z } from 'zod';

import { listCatalogActions } from '../../core/commands/catalog/index.ts';
import { runAction, type RunActionOptions } from '../../core/commands/catalog/run.ts';
import { secretFieldsOfAction } from '../../core/commands/catalog/risks.ts';
import { SECRET_FIELD } from '../../core/commands/secret-fields.ts';
import { redactSecrets } from '../../core/commands/execute.ts';
import { ensureDemoSeeded } from '../../core/actions/demo-seed.ts';
import type { ActionDefinition } from '../../core/commands/registry.ts';
import { TaxModuleOffError } from '../../core/countries/index.ts';
import { refuseTaxRule } from '../../core/countries/refuse.ts';
import { untilInterrupted } from './interrupt.ts';
import { flagSpecsOf, kindOf, numberFromFlag, yargsOptionOf, type FlagSpec } from './catalog-flags.ts';

export const EXIT_DONE = 0;
export const EXIT_FAILED = 1;
export const EXIT_INVALID = 2;
export const EXIT_REFUSED = 3;

/** Flags of the command itself. An input field of the same name is reachable through `--input`. */
const RESERVED_FLAGS = ['input', 'stdin', 'yes'];

/** What the runner needs from its surroundings — real in the CLI, fake in the tests. */
export interface CliDeps {
    /** True when standard input is a terminal. */
    isTTY: boolean;
    /** All of standard input, as text. */
    readStdin(): Promise<string>;
    /** One line from the terminal, not echoed. */
    readSecret(prompt: string): Promise<string>;
    /** A y/N question on the terminal. */
    confirm(prompt: string): Promise<boolean>;
    /** The bytes of a file. */
    readFile(path: string): Uint8Array;
    out(text: string): void;
    err(text: string): void;
    exit(code: number): void;
    /** How the action is run — the ledger, the clock — for tests. */
    run?: Pick<RunActionOptions, 'dbPath' | 'device' | 'now'>;
}

/** A failure that already knows its exit code. */
class CliFailure extends Error {
    constructor(
        readonly code: number,
        message: string,
    ) {
        super(message);
    }
}

const invalid = (message: string) => new CliFailure(EXIT_INVALID, message);
const refused = (message: string) => new CliFailure(EXIT_REFUSED, message);

/** What a schema refused, one line per field: `von: Invalid string: …`. */
function refusedFields(error: z.ZodError): CliFailure {
    return invalid(
        error.issues
            .map((issue) => [issue.path.map(String).join('.'), issue.message].filter(Boolean).join(': '))
            .join('\n'),
    );
}

function messageOf(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

function isObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** The first key at any depth that is a secret and carries a value. */
function secretKeyIn(value: unknown): string | null {
    if (Array.isArray(value)) {
        for (const item of value) {
            const found = secretKeyIn(item);
            if (found) return found;
        }
        return null;
    }
    if (!isObject(value)) return null;
    for (const [key, field] of Object.entries(value)) {
        if (SECRET_FIELD.test(key) && field != null && field !== '') return key;
        const found = secretKeyIn(field);
        if (found) return found;
    }
    return null;
}

function kebab(name: string): string {
    return name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

/**
 * Whether a secret field holds an ARRAY of strings — the archive identities.
 *
 * Such a field cannot be read from one line of standard input: the identities are one per line,
 * the way the identity FILE lists them. So `--stdin identities` takes the REST of standard input
 * as the array, and the field must be the LAST one named in `--stdin` — everything after it would
 * otherwise have nowhere to go.
 */
function isStringArrayField(field: z.ZodType | undefined): boolean {
    if (!field) return false;
    const kind = kindOf(field);
    return kind.kind === 'array' && kind.item === 'string';
}

/**
 * The lines of an identity file: one identity per line, the empty lines and the `#` comments
 * skipped.
 *
 * The format is the identity FILE's own — the same rule `parseIdentities` applies — so a person
 * can pipe the very file they keep next to the backups.
 */
function identityLines(text: string): string[] {
    return text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== '' && !line.startsWith('#'));
}

/** The whole `--input` object: JSON text, `-` for stdin, `@path` for a file. */
async function readInputObject(spec: unknown, deps: CliDeps): Promise<Record<string, unknown>> {
    if (spec === undefined) return {};
    if (typeof spec !== 'string') throw invalid('--input takes one value: JSON, - for stdin or @file.');
    let text = spec;
    if (spec === '-') text = await deps.readStdin();
    else if (spec.startsWith('@')) {
        try {
            text = new TextDecoder().decode(deps.readFile(spec.slice(1)));
        } catch (err) {
            throw invalid(`--input: ${messageOf(err)}`);
        }
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw invalid('--input is not valid JSON.');
    }
    if (!isObject(parsed)) throw invalid('--input must be a JSON object.');
    return parsed;
}

function numberOf(spec: FlagSpec, raw: unknown): number {
    const value = Array.isArray(raw) ? null : numberFromFlag(String(raw));
    if (value === null) {
        throw invalid(
            `--${spec.name} ${String(raw)}: write one number with a point as the decimal mark and no ` +
                'thousands separator, e.g. 4.4 or 232000.',
        );
    }
    return value;
}

/** The value a flag was given, in the form the schema wants. `undefined` when it was not given. */
function valueOf(spec: FlagSpec, raw: unknown, deps: CliDeps): unknown {
    if (raw === undefined) return undefined;
    if (spec.nullable && raw === 'null') return null;
    if (spec.kind.kind === 'json') {
        try {
            return JSON.parse(String(raw));
        } catch {
            throw invalid(`--${spec.name} is not valid JSON.`);
        }
    }
    if (spec.kind.kind === 'number') return numberOf(spec, raw);
    if (spec.kind.kind === 'array' && spec.kind.item === 'number') {
        return (raw as unknown[]).map((item) => numberOf(spec, item));
    }
    if (spec.kind.kind === 'binary') {
        try {
            return deps.readFile(String(raw));
        } catch (err) {
            throw invalid(`--${spec.name}: ${messageOf(err)}`);
        }
    }
    return raw;
}

/** Whether the call asks the person y/N first. */
function needsConfirmation(action: ActionDefinition): boolean {
    return action.approval === true || action.destructive === true || action.terminalOnly === true;
}

/** The refusal or failure of one call, as an exit code and a message on stderr. */
async function runChecked(action: ActionDefinition, argv: Record<string, unknown>, deps: CliDeps): Promise<number> {
    const secrets = secretFieldsOfAction(action);
    const shape = action.input.shape as unknown as Record<string, z.ZodType>;
    const topSecrets = secrets.filter((name) => name in shape);
    const specs = flagSpecsOf(action).filter((s) => !secrets.includes(s.name) && !RESERVED_FLAGS.includes(s.name));

    // No positional arguments, no flag the action does not have.
    const positional = ((argv._ as unknown[]) ?? []).slice(1);
    // yargs reads a lone `-` as a positional, not as the value of `--input`: take it back.
    if (argv.input === '' && positional[0] === '-') {
        argv = { ...argv, input: '-' };
        positional.shift();
    }
    if (positional.length > 0) throw invalid(`Unexpected argument "${String(positional[0])}": the fields are flags.`);
    const known = new Set<string>(['_', '$0', 'demo', 'help', 'version', ...RESERVED_FLAGS]);
    for (const spec of specs) {
        known.add(spec.name);
        known.add(kebab(spec.name));
    }
    for (const key of Object.keys(argv)) {
        if (!known.has(key)) throw invalid(`Unknown flag --${key}.`);
    }

    // The input: `--input` first, the explicit flags over it.
    const stdinFields = ((argv.stdin as unknown[] | undefined) ?? []).map(String);
    if (argv.input === '-' && stdinFields.length > 0) {
        throw invalid('--input - and --stdin both read standard input; use one of them.');
    }
    const input = await readInputObject(argv.input, deps);
    for (const spec of specs) {
        const value = valueOf(spec, argv[spec.name], deps);
        if (value !== undefined) input[spec.name] = value;
    }
    const leaked = secretKeyIn(input);
    if (leaked) {
        throw invalid(
            `"${leaked}" is a secret and is never taken as a flag or inside --input: ` +
                (topSecrets.includes(leaked) ? `use --stdin ${leaked} or the prompt.` : 'it cannot be given here.'),
        );
    }
    for (const field of stdinFields) {
        if (!topSecrets.includes(field)) throw invalid(`--stdin ${field}: it is not a secret field of ${action.name}.`);
    }

    // Validate everything but the secrets first, so a typo does not cost a confirmation and a PIN.
    const required = topSecrets.filter((name) => !shape[name].safeParse(undefined).success);
    const placeholders: Record<string, unknown> = {};
    for (const name of topSecrets) {
        if (!required.includes(name) && !stdinFields.includes(name)) continue;
        // The placeholder has to FIT the field: an array secret takes an array, a scalar one a
        // string. The early check is about the OTHER fields — a typo must not cost a confirmation
        // and a passphrase.
        placeholders[name] = isStringArrayField(shape[name]) ? ['x'] : 'x';
    }
    const early = action.input.safeParse({ ...input, ...placeholders });
    if (!early.success) throw refusedFields(early.error);

    // The confirmation that stands in for the approval queue.
    if (needsConfirmation(action) && (action.terminalOnly || argv.yes !== true)) {
        if (!deps.isTTY) {
            throw refused(
                `${action.name} needs the person's confirmation. ` +
                    (action.terminalOnly
                        ? 'Run it in a terminal; --yes does not replace it.'
                        : 'Run it in a terminal, or pass --yes to confirm.'),
            );
        }
        const reason = action.approvalReason ?? (action.terminalOnly ? action.personOnlyReason : undefined);
        const why = reason ? `\n${reason}` : '';
        const shown = JSON.stringify(redactSecrets(input), null, 2);
        if (!(await deps.confirm(`${action.name}${why}\n${shown}\nRun it? [y/N] `))) throw refused('Cancelled.');
    }

    // The secrets: stdin lines in the order of `--stdin`, else the terminal prompt.
    //
    // An ARRAY secret (the archive identities) takes the REST of standard input — one identity per
    // line — so it must be the LAST field named in `--stdin`. Everything before it is one line per
    // field, as usual.
    const arrayFields = stdinFields.filter((field) => isStringArrayField(shape[field]));
    if (arrayFields.length > 1) {
        throw invalid('--stdin names more than one array field; only the last one may be an array.');
    }
    const arrayField = arrayFields[0];
    if (arrayField && stdinFields[stdinFields.length - 1] !== arrayField) {
        throw invalid(`--stdin ${arrayField} takes the rest of standard input: name it last.`);
    }
    if (stdinFields.length > 0 && deps.isTTY) {
        // Standard input is a terminal: reading it as text would echo the secret while it is typed.
        for (const field of stdinFields) {
            if (field === arrayField) {
                // The identities on a terminal: one per line, until an empty line.
                const lines: string[] = [];
                for (;;) {
                    const line = (await deps.readSecret(`${field} (one per line, empty line ends): `)).trim();
                    if (line === '') break;
                    lines.push(line);
                }
                input[field] = lines;
                continue;
            }
            input[field] = await deps.readSecret(`${field}: `);
        }
    } else if (stdinFields.length > 0) {
        const lines = (await deps.readStdin()).split(/\r?\n/);
        const scalarFields = stdinFields.filter((field) => field !== arrayField);
        scalarFields.forEach((field, i) => {
            if (lines[i] === undefined) throw invalid(`Standard input has no line for --stdin ${field}.`);
            input[field] = lines[i];
        });
        if (arrayField) {
            const rest = lines.slice(scalarFields.length).join('\n');
            const identities = identityLines(rest);
            if (identities.length === 0) throw invalid(`Standard input has no identity for --stdin ${arrayField}.`);
            input[arrayField] = identities;
        }
    }
    for (const field of required) {
        if (field in input) continue;
        if (!deps.isTTY) throw invalid(`${field} is a secret: give it with --stdin ${field}, or run in a terminal.`);
        if (isStringArrayField(shape[field])) {
            // An array secret on a terminal: one per line, until an empty line.
            const lines: string[] = [];
            for (;;) {
                const line = (await deps.readSecret(`${field} (one per line, empty line ends): `)).trim();
                if (line === '') break;
                lines.push(line);
            }
            input[field] = lines;
            continue;
        }
        input[field] = await deps.readSecret(`${field}: `);
    }

    const checked = action.input.safeParse(input);
    if (!checked.success) throw refusedFields(checked.error);

    if (action.requiresCapability) {
        try {
            refuseTaxRule({ capability: action.requiresCapability, defaultKind: action.defaultEntityKind }, input);
        } catch (err) {
            if (err instanceof TaxModuleOffError) throw refused(err.message);
            throw err;
        }
    }

    // A fresh demo has bookings but no invoices or receipts until it is seeded. A no-op outside the demo.
    // Not before the seed itself: it refuses a target that already holds rows.
    if (action.name !== 'seed_demo') await ensureDemoSeeded();
    const run = (signal?: AbortSignal) =>
        runAction(action.name, input, {
            ...deps.run,
            origin: 'cli',
            action,
            ...(signal ? { context: { signal } } : {}),
        });
    const answer = await (action.cancellable ? untilInterrupted(run) : run());
    const reason = action.rejection?.(answer);
    if (reason) {
        deps.err(reason);
        return EXIT_FAILED;
    }
    deps.out(JSON.stringify(answer ?? null, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2));
    return EXIT_DONE;
}

/**
 * Run one action from parsed flags and return the exit code. Nothing here exits the process.
 */
export async function runCatalogAction(
    action: ActionDefinition,
    argv: Record<string, unknown>,
    deps: CliDeps,
): Promise<number> {
    try {
        return await runChecked(action, argv, deps);
    } catch (err) {
        deps.err(messageOf(err));
        return err instanceof CliFailure ? err.code : EXIT_FAILED;
    }
}

/** The yargs command of one action. */
export function catalogCommandOf(action: ActionDefinition, deps: () => CliDeps = terminalDeps): CommandModule {
    return {
        command: action.name,
        // Hidden from yargs' flat list: `steuer --help` shows the actions by group instead.
        describe: false,
        builder: (y) => {
            const secrets = secretFieldsOfAction(action);
            const options: Record<string, Record<string, unknown>> = {};
            for (const spec of flagSpecsOf(action)) {
                if (secrets.includes(spec.name) || RESERVED_FLAGS.includes(spec.name)) continue;
                options[spec.name] = yargsOptionOf(spec);
            }
            options.input = {
                type: 'string',
                describe:
                    'The whole input as JSON, - for stdin or @file; explicit flags win. ' +
                    'A field named input, stdin or yes can only be given here.',
            };
            if (secrets.length > 0) {
                options.stdin = {
                    type: 'array',
                    string: true,
                    describe:
                        `Read a secret from standard input, one line per field (${secrets.join(', ')}). ` +
                        'An array field takes the REST of standard input, one entry per line, and must be named last.',
                };
            }
            if (needsConfirmation(action) && !action.terminalOnly) {
                options.yes = { type: 'boolean', describe: 'Answer the confirmation with yes.' };
            }
            // yargs keeps `--version` for the program's own; an action's field of that name wins here.
            return ('version' in options ? y.version(false) : y)
                .parserConfiguration({ 'dot-notation': false })
                .usage(`$0 ${action.name} [flags]\n\n${action.description}`)
                .options(options as never);
        },
        handler: async (argv) => {
            const d = deps();
            d.exit(await runCatalogAction(action, argv as Record<string, unknown>, d));
        },
    };
}

/** The first sentence of a description. */
export function firstSentence(text: string): string {
    const match = /^[\s\S]*?[.!?](?=\s|$)/.exec(text.trim());
    return (match ? match[0] : text).replace(/\s+/g, ' ').trim();
}

/** The names the generated commands must not take: the top-level commands already registered. */
export function catalogNameClashes(taken: Iterable<string>): string[] {
    const names = new Set(taken);
    return listCatalogActions()
        .map((a) => a.name)
        .filter((name) => names.has(name));
}

/**
 * The generated commands, one per catalog action. An action whose name a hand-written top-level
 * command already holds is left out — never aliased, never renamed — and `catalogNameClashes`
 * reports it.
 */
export function catalogCommands(taken: Iterable<string> = []): CommandModule[] {
    const clashes = new Set(catalogNameClashes(taken));
    return listCatalogActions()
        .filter((action) => !clashes.has(action.name))
        .map((action) => catalogCommandOf(action));
}

/** The `steuer --help` listing of the actions, by group, each with its first sentence. */
export function catalogHelp(): string {
    const groups = new Map<string, ActionDefinition[]>();
    for (const action of listCatalogActions()) {
        const group = action.group ?? 'other';
        groups.set(group, [...(groups.get(group) ?? []), action]);
    }
    const lines = ['Actions (steuer <action> --help shows every field):'];
    for (const group of [...groups.keys()].sort()) {
        lines.push('', `  ${group}`);
        for (const action of groups.get(group) ?? []) {
            lines.push(`    ${action.name}  ${firstSentence(action.description)}`);
        }
    }
    return lines.join('\n');
}

/** The real terminal. Prompts go to stderr, so stdout stays the action's JSON. */
export function terminalDeps(): CliDeps {
    return {
        isTTY: Boolean(process.stdin.isTTY),
        readStdin: readAllStdin,
        readSecret: readHiddenLine,
        confirm: async (prompt) => /^y(es)?$/i.test((await readVisibleLine(prompt)).trim()),
        readFile: (path) => readFileSync(path),
        out: (text) => console.log(text),
        err: (text) => console.error(text),
        exit: (code) => process.exit(code),
    };
}

async function readAllStdin(): Promise<string> {
    const { createInterface } = await import('node:readline');
    const rl = createInterface({ input: process.stdin, terminal: false });
    const lines: string[] = [];
    return new Promise((resolve) => {
        rl.on('line', (line: string) => lines.push(line));
        rl.on('close', () => resolve(lines.join('\n')));
    });
}

export async function readVisibleLine(prompt: string): Promise<string> {
    const { createInterface } = await import('node:readline');
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    return new Promise((resolve) => {
        rl.question(prompt, (answer: string) => {
            rl.close();
            resolve(answer);
        });
    });
}

/** One line from the terminal with echo off. */
export async function readHiddenLine(prompt: string): Promise<string> {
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
