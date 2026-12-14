/**
 * Who decided a write comes from the call's origin, not from a constant (issue #304, step 1d-cli).
 * A made-up action records what `decidedByOf` says; the origin travels through `runAction`.
 */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

import { decidedByOf, decidedByOrigin } from '../../../src/core/commands/decided-by.ts';
import { defineAction } from '../../../src/core/commands/registry.ts';
import { runAction } from '../../../src/core/commands/catalog/run.ts';
import { resetDeviceIdCache } from '../../../src/core/commands/device.ts';
import type { CommandOrigin } from '../../../src/core/commands/envelope.ts';

export default async () => {
    await describe('decidedBy from the origin', async () => {
        let dir = '';
        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'decided-by-'));
            resetDeviceIdCache();
        });
        afterEach(() => rmSync(dir, { recursive: true, force: true }));

        const probe = (effects: 'local' | 'read') =>
            defineAction({
                name: 'probe_decider',
                description: 'Says who decided.',
                schemaVersion: 1,
                input: z.object({ decidedBy: z.string().optional() }),
                effects,
                ...(effects === 'read' ? { network: false } : {}),
                run: (input, context) => ({ by: decidedByOf(context, input.decidedBy) }),
            });

        await it('maps every origin to its decider', async () => {
            expect(decidedByOrigin('mcp')).toBe('mcp');
            expect(decidedByOrigin('assistant')).toBe('assistant');
            expect(decidedByOrigin('cli')).toBe('cli');
            expect(decidedByOrigin('desktop')).toBe('app');
            expect(decidedByOrigin('web')).toBe('web');
        });

        await it('lets a named decider win and invents none without an origin', async () => {
            expect(decidedByOf({ origin: 'cli' }, 'pascal')).toBe('pascal');
            expect(decidedByOf({}, undefined)).toBe(undefined);
            expect(decidedByOf(undefined, null)).toBe(undefined);
        });

        await it('gives a write the decider of the origin it was run under', async () => {
            const dbPath = join(dir, 'ledger.db');
            const origins: CommandOrigin[] = ['mcp', 'assistant', 'cli', 'desktop'];
            for (const origin of origins) {
                const answer = (await runAction('probe_decider', {}, { origin, dbPath, action: probe('local') })) as {
                    by: string;
                };
                expect(answer.by).toBe(decidedByOrigin(origin));
            }
            const named = (await runAction(
                'probe_decider',
                { decidedBy: 'pascal' },
                { origin: 'cli', dbPath, action: probe('local') },
            )) as { by: string };
            expect(named.by).toBe('pascal');
        });

        await it('gives a read the origin too', async () => {
            const answer = (await runAction('probe_decider', {}, { origin: 'cli', action: probe('read') })) as {
                by: string;
            };
            expect(answer.by).toBe('cli');
        });
    });
};
