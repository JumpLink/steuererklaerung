/**
 * `approvals` — the assistant's approval queue from the terminal (ADR 0008): list, show, approve,
 * reject. A submission to ELSTER is approved by SENDING it, which needs the keystore PIN, so that
 * one asks on a terminal only and refuses anywhere else; the PIN goes straight to the sender and is
 * never stored. A bank fetch is run by the app (it answers the TAN) and is refused here.
 */

import type { CommandModule } from 'yargs';
import type { ApprovalRecord } from '@steuererklaerung/store';
import {
    decideApprovalRequest,
    getApprovalRequest,
    listApprovalRequests,
} from '../../core/actions/assistant/approvals.ts';
import { completeSubmissionApproval, type SubmissionDetails } from '../../core/actions/assistant/submission-request.ts';
import { resolveEntityElster } from '../../core/config/accessors.ts';
import { readSecret } from './elster/pin.ts';
import { pickArgv } from './output.ts';

export interface ApproveDeps {
    isTTY: boolean;
    readPin: (prompt: string) => Promise<string>;
    complete: typeof completeSubmissionApproval;
}

const realDeps = (): ApproveDeps => ({
    isTTY: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    readPin: readSecret,
    complete: completeSubmissionApproval,
});

function line(r: ApprovalRecord): string {
    return `${r.id}  ${r.status.padEnd(8)}  ${r.createdAt}  ${r.tool}  ${r.summary}`;
}

/** Approve one request. Returns the text to print; throws when it cannot be approved here. */
export async function approveFromCli(id: string, deps: ApproveDeps = realDeps()): Promise<string> {
    const record = getApprovalRequest(id);
    if (!record) throw new Error(`Keine Anfrage ${id}.`);
    if (record.status !== 'pending') throw new Error(`Die Anfrage ist schon ${record.status}.`);
    // A bank fetch is run by the app, which answers the bank's TAN inside that one call; the
    // terminal has no such call, so there is nothing here to approve.
    if (record.kind === 'bank') {
        throw new Error(
            'Ein Bankabruf wird in der App ausgeführt — dort fragt sie die TAN und ruft die Bank ab. Im Terminal lässt er sich nicht freigeben; ablehnen geht mit „reject“.',
        );
    }
    // Without this, an agent with a shell could approve its own request; a person sits at a terminal.
    if (!deps.isTTY) {
        throw new Error(
            record.kind === 'submission'
                ? 'Eine Übermittlung an ELSTER braucht die Zertifikats-PIN und lässt sich nur in einem Terminal freigeben — oder in der App.'
                : 'Eine Freigabe geht nur in einem Terminal — oder in der App.',
        );
    }
    if (record.kind !== 'submission') {
        if (!decideApprovalRequest(id, 'approved')) throw new Error('Die Anfrage wurde inzwischen entschieden.');
        return `Freigegeben: ${id}. Der Assistent führt den Aufruf aus, sobald er darauf wartet.`;
    }
    const d = record.details as SubmissionDetails;
    const keystore = resolveEntityElster(d.entity)?.keystore_path;
    if (!keystore) throw new Error(`Entität '${d.entity}' hat keinen keystore_path in der Config.`);
    const pin = await deps.readPin(`PIN für ${d.entity} (${keystore}) — sendet ${record.summary} `);
    if (!pin) throw new Error('Keine PIN eingegeben — nichts gesendet.');
    const result = await deps.complete(id, { keystorePath: keystore, pin });
    return result.ok ? `Gesendet: ${result.message}` : `Nicht gesendet: ${result.message}`;
}

export const approvalsCommand: CommandModule = {
    command: 'approvals',
    describe: 'Anfragen des Assistenten: auflisten, ansehen, freigeben, ablehnen',
    handler: () => {},
    builder: (yargs) =>
        yargs
            .demandCommand(1, 'Unterkommando wählen: list, show, approve, reject')
            .command({
                command: 'list',
                describe: 'Offene Anfragen (--all: alle)',
                builder: (y) => y.option('all', { type: 'boolean', default: false }),
                handler: (argv) => {
                    const all = Boolean(pickArgv<boolean>(argv as Record<string, unknown>, 'all'));
                    const rows = listApprovalRequests(all ? undefined : 'pending');
                    if (rows.length === 0) console.log(all ? 'Keine Anfragen.' : 'Keine offenen Anfragen.');
                    for (const r of rows) console.log(line(r));
                },
            })
            .command({
                command: 'show <id>',
                describe: 'Eine Anfrage mit Argumenten und Ergebnis',
                builder: (y) => y.positional('id', { type: 'string', demandOption: true }),
                handler: (argv) => {
                    const id = pickArgv<string>(argv as Record<string, unknown>, 'id') as string;
                    const r = getApprovalRequest(id);
                    if (!r) throw new Error(`Keine Anfrage ${id}.`);
                    console.log(JSON.stringify(r, null, 2));
                },
            })
            .command({
                command: 'approve <id>',
                describe: 'Freigeben (eine Übermittlung fragt die PIN im Terminal; ein Bankabruf läuft nur in der App)',
                builder: (y) => y.positional('id', { type: 'string', demandOption: true }),
                handler: async (argv) => {
                    console.log(
                        await approveFromCli(pickArgv<string>(argv as Record<string, unknown>, 'id') as string),
                    );
                },
            })
            .command({
                command: 'reject <id>',
                describe: 'Ablehnen',
                builder: (y) => y.positional('id', { type: 'string', demandOption: true }),
                handler: (argv) => {
                    const id = pickArgv<string>(argv as Record<string, unknown>, 'id') as string;
                    if (!decideApprovalRequest(id, 'rejected')) throw new Error('Die Anfrage ist nicht mehr offen.');
                    console.log(`Abgelehnt: ${id}.`);
                },
            }),
};
