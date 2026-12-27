/**
 * The `steuer` CLI: the command registry, the argument parsing and the teardown discipline each
 * runtime needs.
 *
 * This is a FUNCTION rather than a module body because two entries run it: `src/index.ts` (the
 * standalone `dist/steuer.*.mjs` bundles) and the packaged desktop entry
 * (`frontends/desktop/main.ts`) — and that entry is the only thing a macOS .app, a Windows exe or
 * a Flatpak ships. While this lived in a module body the packaged app could not reach it, so every
 * argument the desktop entry did not special-case fell through to `runAdwaitaApp()`:
 * `steuererklaerung --help` printed nothing and hung on the GLib loop (issue #133).
 *
 * The entry that calls it must end afterwards. On GJS `holdMainLoop()` then keeps the process until a
 * command calls `process.exit()`. The two other ways to wait both failed:
 * - `await` a promise that never settles: GJS asks for work in a circle while a top-level await is
 *   pending, so `steuer web`, `serve` and `mcp` kept one processor core busy without doing anything.
 * - `loop.run()` here: a module that any import makes asynchronous (Lotsman's widget does since 0.9)
 *   is evaluated in a promise job, and a loop entered from there does not flush the promise-job
 *   queue. Every command of the packaged app hung.
 */

import 'dotenv/config';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { holdMainLoop } from '@gjsify/utils/main-loop';

import type { CommandModule } from 'yargs';

import { mcpCommand, webCommand, serveCommand } from './index.ts';
import { catalogCommands, catalogHelp } from './catalog-commands.ts';
import { installMigrationBackup } from '../../core/actions/backup.ts';
import { applyDemoEnv } from '../../core/config/demo.ts';
import { setFinTSInteraction } from '../../core/clients/fints/interaction.ts';
import { terminalFinTSInteraction } from './fints-interaction.ts';
import { applyPathEnv } from '../../core/paths.ts';
import { guardStore } from '../../core/vault/state.ts';
import { APP_VERSION } from '../desktop/constants.ts';

/** The three commands that start a frontend. Every other command is generated from the action catalog. */
export const CLI_COMMAND_MODULES: CommandModule[] = [mcpCommand, webCommand, serveCommand];

/** The names the hand-written commands hold at the top level — a generated command may not take one. */
const CLI_COMMAND_NAMES = CLI_COMMAND_MODULES.flatMap((m) =>
    (Array.isArray(m.command) ? m.command : [m.command ?? '']).map((c) => String(c).split(/\s+/)[0]),
);

function reportError(err: unknown): void {
    // With yargs' `.fail(false)` (below) yargs no longer prints its own usage dump on a
    // validation/demandCommand failure — so we surface every error's message here, exactly once.
    // For a YError that message is the demandCommand/validation hint (e.g. "Use a command: …").
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
}

const parseArgs = () =>
    yargs(hideBin(process.argv))
        .command(CLI_COMMAND_MODULES)
        // One command per catalog action.
        .command(catalogCommands(CLI_COMMAND_NAMES))
        .epilogue(catalogHelp())
        .option('demo', {
            type: 'boolean',
            default: false,
            describe: 'Gegen das mitgelieferte Demo-Workspace (app/demo) laufen — keine echten Daten',
        })
        .demandCommand(1, 'Bitte ein Kommando angeben — „steuer --help" zeigt alle verfügbaren Kommandos.')
        // Reject unknown commands instead of silently resolving — on GJS an unmatched
        // command would otherwise leave the main loop running forever (hang); on Node it
        // would exit 0. With this, both reject → reportError → exit 1.
        .strictCommands()
        // The product is `steuererklaerung`; the command is the short `steuer` — every usage line,
        // help page and validation error must name what the user actually types.
        .scriptName('steuer')
        // yargs would read the version from the nearest package.json, which a packaged build does
        // not carry — `--version` printed "unknown" from the Windows MSI.
        .version(APP_VERSION)
        .help()
        // Don't let yargs print its own multi-line usage dump on a validation/demandCommand failure
        // — it otherwise doubled with the hint we print in reportError (once from yargs, once from
        // us). `.fail(false)` makes yargs THROW instead of printing; reportError then prints the
        // single-line hint. The full command table is still available via `--help`.
        .fail(false)
        .exitProcess(false)
        .parseAsync();

/**
 * Run the CLI for this process' `process.argv`. Returns as soon as parsing is under way: on Node the
 * pending work keeps the process alive, on GJS the held main loop does until a command calls
 * `process.exit()`.
 */
export function runCli(): void {
    // Demo mode (STEUER_DEMO=1 / --demo): redirect config + store paths to app/demo BEFORE anything
    // reads them, so the fictional demo data stays fully isolated from real data. No-op in normal
    // use, and safe to repeat — the packaged entry has already called these for its own startup.
    applyDemoEnv();
    installMigrationBackup();
    // Then give a FRESH installation a home: without this, an app launched from the GNOME overview
    // has cwd `/` or `$HOME` and finds no manifest at all. Strictly additive — an existing
    // installation (a manifest in cwd, an override, a store beside the module) is left exactly as
    // it was.
    applyPathEnv();
    guardStore();
    // The terminal answers the bank's TAN/PIN questions. Registered here rather than inside the
    // FinTS client so the same session code can serve a window (see core/clients/fints/interaction.ts).
    // A script has nobody to ask: there the refusing default stays, instead of a silent wait on stdin.
    if (process.stdin.isTTY) setFinTSInteraction(terminalFinTSInteraction);

    // yargs (with exitProcess(false) + fail(false)) can throw *synchronously* for some nested
    // demandCommand failures instead of rejecting. On GJS that surfaces as an uncaught "Module threw
    // an exception"; on Node it's an uncaught throw. Normalize it to a rejection so the handlers below
    // report it exactly once (reportError prints the hint — yargs no longer prints its own).
    let parsed: ReturnType<typeof parseArgs>;
    try {
        parsed = parseArgs();
    } catch (err) {
        parsed = Promise.reject(err);
    }

    // Runtime detection: @gjsify/node-gi defines `imports` and `print` under node too, only gjsify's
    // process shim on GJS reports `versions.gjs`.
    const isGjs = typeof (process.versions as Record<string, string | undefined>).gjs === 'string';

    if (!isGjs) {
        parsed.catch(reportError);
        return;
    }

    // Pumps the I/O of async command handlers (and of the long-lived servers) and sleeps in between.
    holdMainLoop();

    // Most commands kick off async work and call process.exit() themselves when it finishes, relying
    // on Node keeping its event loop alive in the meantime. So this waits until that happens — it must
    // NOT end merely because parseAsync settled: a synchronous, fire-and-forget handler settles it long
    // before its work (and its process.exit) completes. We only step in where nothing else will exit:
    //   - parse/validation errors (rejection) → report + exit;
    //   - yargs' built-in --help / --version → they resolve with no command running.
    //
    // Always exit via process.exit(); a bare imports.system.exit() from an async continuation sets GJS's
    // exit flag without quitting the loop and would hang.
    parsed.then(
        (argv) => {
            const a = argv as Record<string, unknown> | undefined;
            // Only --help / --version resolve here with nothing left to run.
            if (a?.help || a?.version) process.exit(typeof process.exitCode === 'number' ? process.exitCode : 0);
            // Otherwise a command's async work is in flight and will call process.exit().
        },
        (err) => {
            reportError(err);
            process.exit(typeof process.exitCode === 'number' ? process.exitCode : 1);
        },
    );
}
