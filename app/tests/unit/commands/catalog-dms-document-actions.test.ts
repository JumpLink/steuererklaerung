/**
 * The DMS inbox and document-workflow actions that were hand-written MCP tools (issue #304,
 * step 2c, PR 4). Deleting the tools must lose no guard: every write keeps the effects and the
 * annotations its tool had, and a plan stays a read while its apply stays a write.
 */
import { describe, expect, it } from '@gjsify/unit';

import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import { catalogToolTier } from '../../../src/core/actions/assistant/write-tiers.ts';

export default async () => {
    await describe('the DMS and document-workflow actions', async () => {
        await it('keeps the effects and annotations of every write the tools had', async () => {
            const writes: Record<string, { effects: string; idempotent: boolean; destructive: boolean }> = {
                apply_document_metadata: { effects: 'external', idempotent: true, destructive: false },
                set_payment_status: { effects: 'external', idempotent: true, destructive: false },
                apply_reconcile_open_items: { effects: 'external', idempotent: true, destructive: false },
                apply_fints_statements: { effects: 'external', idempotent: true, destructive: false },
                link_documents: { effects: 'external', idempotent: true, destructive: false },
                add_document_rule: { effects: 'local', idempotent: true, destructive: false },
                remove_document_rule: { effects: 'local', idempotent: true, destructive: true },
                mail_fetch: { effects: 'external', idempotent: false, destructive: false },
            };
            for (const [name, want] of Object.entries(writes)) {
                const action = CATALOG[name];
                expect(action).toBeDefined();
                expect(action.effects).toBe(want.effects);
                expect(Boolean(action.idempotent)).toBe(want.idempotent);
                expect(Boolean(action.destructive)).toBe(want.destructive);
            }
        });

        await it('keeps the plans reads, so a plan never needs a write grant', async () => {
            for (const name of [
                'plan_reconcile_open_items',
                'plan_fints_statements',
                'propose_document_metadata',
                'match_payment',
                'generate_sepa_qr',
                'list_dms_inbox',
                'get_dms_document',
                'list_document_rules',
                'get_document_origin',
            ]) {
                expect(CATALOG[name].effects).toBe('read');
            }
        });

        await it('lets the writes run on their own, as the tools did (reported in the PR)', async () => {
            for (const name of [
                'apply_document_metadata',
                'set_payment_status',
                'apply_reconcile_open_items',
                'apply_fints_statements',
                'link_documents',
                'add_document_rule',
                'remove_document_rule',
            ]) {
                expect(catalogToolTier(name)).toBe('autonomous');
            }
        });

        await it('builds a scan-to-pay code without touching the network', async () => {
            const out = (await CATALOG['generate_sepa_qr'].run({
                name: 'Beispiel GmbH',
                iban: 'DE02120300000000202051',
                amount: 12.5,
                currency: 'EUR',
                remittance: 'RE-1',
            })) as { epc?: string; payload?: string };
            expect(JSON.stringify(out).includes('BCD')).toBe(true);
        });

        await it('refuses to link a document to itself', async () => {
            let message = '';
            try {
                await CATALOG['link_documents'].run({ sourceDocumentId: 7, targetDocumentId: 7, relation: 'related' });
            } catch (e) {
                message = String(e);
            }
            expect(message.length).toBeGreaterThan(0);
        });
    });
};
