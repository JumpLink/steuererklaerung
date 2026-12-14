/**
 * The filing actions that were hand-written MCP tools (issue #304, step 2c, PR 7). Deleting the
 * tools must lose no guard: every write keeps the tier, the effects, the capability and the
 * annotations its tool had, and the agent never transmits or signs.
 */
import { describe, expect, it } from '@gjsify/unit';

import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import { catalogToolTier } from '../../../src/core/actions/assistant/write-tiers.ts';
import { registerCatalogToolTiersForAllGroups } from '../../../src/frontends/mcp/catalog-registry.ts';

export default async () => {
    await describe('the filing actions', async () => {
        await it('keeps the effects, capability and annotations of every write the tools had', async () => {
            const writes: Record<
                string,
                { effects: string; idempotent: boolean; capability: string | undefined; approval: boolean }
            > = {
                create_filing_snapshot: {
                    effects: 'external',
                    idempotent: false,
                    capability: 'taxFiling',
                    approval: false,
                },
                record_web_filing: { effects: 'external', idempotent: false, capability: 'taxFiling', approval: false },
                revoke_signoff: { effects: 'local', idempotent: true, capability: 'taxFiling', approval: false },
                lock_period: { effects: 'local', idempotent: true, capability: 'taxFiling', approval: true },
                request_submission: { effects: 'external', idempotent: false, capability: undefined, approval: true },
            };
            for (const [name, want] of Object.entries(writes)) {
                const action = CATALOG[name];
                expect(action).toBeDefined();
                expect([name, action.effects]).toStrictEqual([name, want.effects]);
                expect([name, Boolean(action.idempotent)]).toStrictEqual([name, want.idempotent]);
                expect([name, Boolean(action.destructive)]).toStrictEqual([name, false]);
                expect([name, action.requiresCapability]).toStrictEqual([name, want.capability]);
                expect([name, action.approval === true]).toStrictEqual([name, want.approval]);
                if (want.approval) expect((action.approvalReason?.length ?? 0) > 0).toBe(true);
            }
        });

        await it('keeps the reads reads, with the capability their tools had', async () => {
            const reads: Record<string, string> = {
                list_filing_snapshots: 'taxFiling',
                read_signoff_status: 'taxFiling',
                check_submit_readiness: 'electronicFiling',
                read_zve: 'incomeTax',
            };
            for (const [name, capability] of Object.entries(reads)) {
                expect([name, CATALOG[name].effects]).toStrictEqual([name, 'read']);
                expect([name, CATALOG[name].requiresCapability]).toStrictEqual([name, capability]);
            }
            expect(CATALOG['read_zve'].defaultEntityKind).toBe('privat');
        });

        await it('derives the tiers from the action fields', async () => {
            registerCatalogToolTiersForAllGroups();
            expect(catalogToolTier('create_filing_snapshot')).toBe('autonomous');
            expect(catalogToolTier('record_web_filing')).toBe('autonomous');
            expect(catalogToolTier('revoke_signoff')).toBe('autonomous');
            expect(catalogToolTier('lock_period')).toBe('approval');
            expect(catalogToolTier('request_submission')).toBe('approval');
            expect(catalogToolTier('read_zve')).toBe(null);
        });

        await it('queues the submission itself and confirms it at every level', async () => {
            expect(CATALOG['request_submission'].selfQueueing).toBe(true);
            expect(CATALOG['request_submission'].neverUnattended).toBe(true);
            // Only the submission carries the flag.
            const flagged = Object.values(CATALOG).filter((action) => action.neverUnattended);
            expect(flagged.map((action) => action.name)).toStrictEqual(['request_submission']);
        });

        await it('keeps the sign-off and the submission person-only', async () => {
            for (const name of ['sign_off_filing', 'submit_filing']) {
                expect([name, CATALOG[name].personOnly]).toStrictEqual([name, true]);
                expect([name, CATALOG[name].approval]).toStrictEqual([name, undefined]);
            }
        });
    });
};
