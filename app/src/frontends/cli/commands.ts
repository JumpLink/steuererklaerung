/**
 * `steuer commands` — the command journal from the terminal (ADR 0006 point 5): what the app
 * processed, in which order, from which device.
 *
 * The listing shows seq, time, origin, action and status — NEVER the input. The input holds the
 * call's arguments, and those carry tax numbers, amounts and document references; `list` is a
 * report a person skims, and a report that dumps personal data into a terminal is a report that
 * ends up in a screenshot. `--show <id>` prints ONE command with its input — that is the
 * deliberate way to see it.
 *
 * The status is one of `accepted` (the action ran), `rejected` (it did not run — bad input, or
 * it threw) or `conflict` (it did not run — the row it wanted to change had changed since the
 * caller read it; ADR 0006 point 7).
 */

import type { CommandModule } from 'yargs';
import type { CommandJournalEntry } from '@steuererklaerung/store';

import { commandById, commandJournal } from '../../core/actions/commands.ts';
import { pickArgv, printJson } from './output.ts';

const DEFAULT_LIMIT = 50;

/** One line per command: what happened, when, from where — and nothing that carries data. */
function line(entry: CommandJournalEntry): string {
    return [
        String(entry.seq).padStart(5),
        entry.createdAt,
        entry.origin.padEnd(9),
        entry.action.padEnd(38),
        entry.status,
    ].join('  ');
}

function printList(entries: CommandJournalEntry[]): void {
    if (entries.length === 0) {
        console.log('Keine Kommandos im Journal.');
        return;
    }
    console.log('  seq  created_at                origin      action                                 status');
    for (const entry of entries) console.log(line(entry));
}

export const commandsCommand: CommandModule = {
    command: 'commands',
    describe: 'Das Kommando-Journal: welche Schreibvorgänge die App verarbeitet hat (Reihenfolge, Herkunft, Status)',
    handler: () => {},
    builder: (yargs) =>
        yargs
            .demandCommand(1, 'Unterkommando wählen: list, show')
            .command({
                command: 'list',
                describe: 'Die letzten Kommandos (--limit N: wie viele, --json: als JSON). Zeigt nie die Argumente.',
                builder: (y) =>
                    y
                        .option('limit', { type: 'number', default: DEFAULT_LIMIT, describe: 'Wie viele Zeilen' })
                        .option('json', { type: 'boolean', default: false, describe: 'Als JSON ausgeben' }),
                handler: (argv) => {
                    const args = argv as Record<string, unknown>;
                    const limit = Number(pickArgv<number>(args, 'limit') ?? DEFAULT_LIMIT);
                    const json = Boolean(pickArgv<boolean>(args, 'json'));
                    const entries = commandJournal({ limit });
                    // The listing never carries the input — only `--show` does.
                    if (json) {
                        printJson(
                            entries.map((e) => ({
                                seq: e.seq,
                                id: e.id,
                                createdAt: e.createdAt,
                                appliedAt: e.appliedAt,
                                origin: e.origin,
                                action: e.action,
                                status: e.status,
                            })),
                        );
                        return;
                    }
                    printList(entries);
                },
            })
            .command({
                command: 'show <id>',
                describe: 'Ein Kommando mit seinen Argumenten und der Antwort',
                builder: (y) => y.positional('id', { type: 'string', demandOption: true }),
                handler: (argv) => {
                    const id = pickArgv<string>(argv as Record<string, unknown>, 'id') as string;
                    const entry = commandById(id);
                    if (!entry) throw new Error(`Kein Kommando ${id}.`);
                    console.log(JSON.stringify(entry, null, 2));
                },
            }),
};
