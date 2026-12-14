/**
 * `steuer approvals`: a submission is approved only on a terminal, with the PIN asked there; a
 * generic request is a plain decision. Temp ledger, fake sender — nothing calls ERiC.
 */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { getApprovalRequest, requestApproval } from '../../../src/core/actions/assistant/approvals.ts';
import { approveFromCli } from '../../../src/frontends/cli/approvals.ts';

export default async () => {
    await describe('steuer approvals', async () => {
        let dir = '';
        let before: string | undefined;
        let store: { dbPath: string; signalPath: string };

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'approvals-cli-'));
            before = process.env.LEDGER_DB_PATH;
            process.env.LEDGER_DB_PATH = join(dir, 'ledger.db');
            store = { dbPath: join(dir, 'ledger.db'), signalPath: join(dir, 'signal') };
        });
        afterEach(() => {
            if (before === undefined) delete process.env.LEDGER_DB_PATH;
            else process.env.LEDGER_DB_PATH = before;
            rmSync(dir, { recursive: true, force: true });
        });

        const fail = () => {
            throw new Error('must not be called');
        };

        await it('refuses a submission without a terminal and asks for no PIN', async () => {
            const r = requestApproval(
                {
                    session: 's',
                    kind: 'submission',
                    tool: 'request_submission',
                    args: {},
                    summary: 'Submit X.',
                    details: { entity: 'e' },
                },
                store,
            );
            let message = '';
            try {
                await approveFromCli(r.id, { isTTY: false, readPin: fail as never, complete: fail as never });
            } catch (err) {
                message = (err as Error).message;
            }
            expect(message.includes('Terminal')).toBe(true);
            expect(getApprovalRequest(r.id, store)?.status).toBe('pending');
        });

        await it('refuses a generic request without a terminal', async () => {
            const r = requestApproval(
                { session: 's', kind: 'generic', tool: 'elster_lock_period', args: {}, summary: 'Run.' },
                store,
            );
            let message = '';
            try {
                await approveFromCli(r.id, { isTTY: false, readPin: fail as never, complete: fail as never });
            } catch (err) {
                message = (err as Error).message;
            }
            expect(message.includes('Terminal')).toBe(true);
            expect(getApprovalRequest(r.id, store)?.status).toBe('pending');
        });

        await it('approves a generic request on a terminal without a PIN', async () => {
            const r = requestApproval(
                { session: 's', kind: 'generic', tool: 'elster_lock_period', args: {}, summary: 'Run.' },
                store,
            );
            await approveFromCli(r.id, { isTTY: true, readPin: fail as never, complete: fail as never });
            expect(getApprovalRequest(r.id, store)?.status).toBe('approved');
        });
    });
};
