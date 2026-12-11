/**
 * The CLI's leaf commands, enumerated from the CLI definition itself (ADR 0006 step 2b).
 *
 * The parity table (`app/src/frontends/cli/parity.ts`) names every CLI leaf command — the way the
 * user types it (`elster est report`) — and says what the MCP server offers for it. That table is
 * only trustworthy if its KEYS come from the CLI and not from a list someone typed: a hand-written
 * list drifts the moment a command is added, renamed or removed, and the drift is invisible.
 *
 * So this module walks the **real** yargs command tree: it takes the same `CommandModule` objects
 * `main.ts` registers, calls their `builder` functions against a recording yargs instance and
 * collects the commands. A command is a **leaf** when it has no subcommand of its own — a group
 * (`elster`) only dispatches, so the leaf below it (`elster est report`) is the command the user
 * actually runs.
 *
 * ## Why a recording yargs instance and not the source text
 *
 * The CLI declares its commands as plain objects (`command`, `describe`, `builder`, `handler`), and
 * the `builder` is where the subcommands live — as a function that takes a yargs instance and
 * returns one. Reading the source text would mean re-implementing the parser; driving the real
 * `builder` means the enumeration follows the definition into every nesting level, including the
 * ones a source scan would miss (a command built in a helper, a list of commands built in a loop).
 *
 * The recording instance is the real `yargs` with its `command()` wrapped: the builders run exactly
 * as they do in production, they only hand the commands to a recorder instead of a parser.
 */

import yargs from 'yargs';

import type { CommandModule } from 'yargs';

/** One command of the CLI tree, as the user types it. */
export interface CliLeafCommand {
    /** The command path, space-separated: `elster est report`. */
    path: string;
    /** The command's own name, the last segment: `report`. */
    name: string;
    /** The command's `describe` text, or an empty string. */
    describe: string;
}

/** The command modules the CLI registers, in the order `main.ts` registers them. */
export interface CliCommandTree {
    /** The top-level command modules. */
    modules: CommandModule[];
}

/**
 * The command's own name(s) — a command may declare an alias (`['liste', '$0']`).
 *
 * The `$0` marker is yargs' way of saying "this command is the default of its parent". It is not
 * a name of its own, so it is dropped; the alias that remains is the command's real name.
 */
function commandNames(command: CommandModule['command']): string[] {
    if (typeof command === 'string') return [command];
    return (command ?? []).filter((name) => name !== '$0');
}

/**
 * The command's own name — the first one that is not the `$0` default marker.
 */
function commandName(command: CommandModule['command']): string {
    return commandNames(command)[0] ?? '';
}

/**
 * Strip the positional arguments from a command string: `bank-account <id>` → `bank-account`.
 *
 * The user types `qonto bank-account <id>`, but the COMMAND is `qonto bank-account` — the `<id>` is
 * the command's argument, not a second level of the tree. The same holds for the optional form
 * (`transactions [bank-account-id]`) and for the variadic one (`ids..`).
 */
function withoutArguments(name: string): string {
    return name.split(/\s+/)[0] ?? name;
}

/** The names of a command's own subcommands, recorded from its `builder`. */
interface Recorded {
    /** The path of the command the builder belongs to. */
    path: string;
    /** The module the builder belongs to. */
    module: CommandModule;
}

/**
 * Walk the command tree and collect every command with its path.
 *
 * A command that registers NO subcommand is a leaf: it is the command the user runs. A command
 * that registers subcommands is a group — the leaves below it are collected instead.
 */
function walk(recorded: Recorded[], into: CliLeafCommand[]): void {
    for (const entry of recorded) {
        const module = entry.module;
        const builder = module.builder;
        // A command without a builder has no subcommands of its own — a leaf.
        if (typeof builder !== 'function') {
            into.push({
                path: entry.path,
                name: withoutArguments(commandName(module.command)),
                describe: typeof module.describe === 'string' ? module.describe : '',
            });
            continue;
        }
        const children = recordSubcommands(builder, entry.path);
        if (children.length === 0) {
            into.push({
                path: entry.path,
                name: withoutArguments(commandName(module.command)),
                describe: typeof module.describe === 'string' ? module.describe : '',
            });
            continue;
        }
        walk(children, into);
    }
}

/**
 * Run a command's `builder` against a recording yargs instance and collect the subcommands.
 *
 * The builder returns a yargs instance; the recording instance records every `.command()` call on
 * itself AND on whatever the builder returns, so a builder that builds a new instance
 * (`y.command(...)` returns the same instance, but a builder that calls `yargs([])` would not) is
 * still caught.
 *
 * `prefix` is the path of the command the builder belongs to — the subcommands are recorded with
 * it, so a leaf three levels down keeps its whole path.
 */
function recordSubcommands(builder: (y: never) => unknown, prefix = ''): Recorded[] {
    const found: Recorded[] = [];
    const recorder = yargs([]);
    const wrap = (instance: Record<string, unknown>) => {
        const original = instance.command as (...a: unknown[]) => unknown;
        instance.command = (...args: unknown[]) => {
            const module = args.find((a) => typeof a === 'object' && a !== null) as CommandModule | undefined;
            if (module?.command !== undefined) {
                const name = withoutArguments(commandName(module.command));
                found.push({ path: prefix ? `${prefix} ${name}` : name, module });
            }
            const result = original.apply(instance, args) as Record<string, unknown> | undefined;
            // The builder may return a DIFFERENT instance — wrap that one too.
            if (result && typeof result === 'object' && result !== instance) wrap(result);
            return result;
        };
    };
    wrap(recorder as unknown as Record<string, unknown>);
    const result = builder(recorder as never) as Record<string, unknown> | undefined;
    if (result && typeof result === 'object') wrap(result);
    return found;
}

/**
 * Every CLI leaf command, by the path the user types.
 *
 * The paths are sorted, so the list is stable — a test can compare it, and a person can read it.
 */
export function listCliLeafCommands(tree: CliCommandTree): CliLeafCommand[] {
    const leaves: CliLeafCommand[] = [];
    // The top level is walked the same way as every other level: the top-level modules are the
    // commands of the root, so their path is their own name.
    const top: Recorded[] = tree.modules.map((module) => ({
        path: withoutArguments(commandName(module.command)),
        module,
    }));
    walk(top, leaves);
    return leaves.sort((a, b) => a.path.localeCompare(b.path));
}
