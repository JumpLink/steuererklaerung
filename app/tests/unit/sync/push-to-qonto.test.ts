/** The bulk upload of receipts to Qonto: which documents it takes, and what a failure does. */
import { afterEach, beforeEach, describe, expect, it, vi } from '@gjsify/unit';
import { rmSync } from 'node:fs';

import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import type { PushDocumentsResult } from '../../../src/core/actions/sync/push-to-qonto.ts';
import { writeManifestFixture } from '../../helpers/manifest-fixture.ts';

const TX = 101;
const ATTACHMENT = 102;
const SETTLED = 104;

const doc = (id: number, fields: Record<number, string>) => ({
    id,
    title: `Beleg ${id}`,
    original_file_name: `${id}.pdf`,
    custom_fields: Object.entries(fields).map(([field, value]) => ({ field: Number(field), value })),
});

const DOCS = [
    doc(1, { [TX]: 'tx-1', [SETTLED]: '2026-03-01' }),
    doc(2, { [TX]: 'tx-2', [ATTACHMENT]: 'att-2', [SETTLED]: '2026-03-02' }),
    doc(3, { [SETTLED]: '2026-03-03' }),
    doc(4, { [TX]: 'tx-4', [SETTLED]: '2026-03-04' }),
    doc(5, { [TX]: 'tx-5', [SETTLED]: '2026-04-05' }),
];

export default async () => {
    await describe('push_document_to_qonto', async () => {
        let writes: string[] = [];
        let dir = '';
        let workspace: string | undefined;
        const push = (input: Record<string, unknown>) =>
            CATALOG.push_document_to_qonto.run(input) as Promise<PushDocumentsResult>;

        beforeEach(() => {
            writes = [];
            workspace = process.env.STEUER_WORKSPACE;
            const made = writeManifestFixture({
                entities: [{ id: 'e', name: 'Test', kind: 'gbr', accounts: ['qonto:*'] }],
                paperless: {
                    document_type_ids: { incoming_invoice: 11, outgoing_invoice: 12 },
                    custom_field_ids: {
                        qonto_transaction_id: TX,
                        qonto_attachment_id: ATTACHMENT,
                        qonto_settled_at: SETTLED,
                    },
                },
            });
            dir = made.dir;
            process.env.STEUER_WORKSPACE = made.path;
            vi.stubEnv('PAPERLESS_BASE_URL', 'https://paperless.example.invalid');
            vi.stubEnv('PAPERLESS_API_TOKEN', 'demo-token');
            vi.stubEnv('QONTO_ENV', 'production');
            vi.stubEnv('QONTO_SIGN_IN', 'org-id');
            vi.stubEnv('QONTO_SECRET_KEY', 'demo-secret');
            vi.stubGlobal(
                'fetch',
                vi.fn(async (given: unknown, init?: { method?: string }) => {
                    const url = String(given);
                    const method = init?.method ?? 'GET';
                    const answer = (body: unknown, status = 200) => ({
                        ok: status < 400,
                        status,
                        headers: new Map(),
                        text: async () => JSON.stringify(body),
                        json: async () => body,
                        arrayBuffer: async () => new Uint8Array([1]).buffer,
                    });
                    if (method !== 'GET') writes.push(`${method} ${url}`);
                    if (url.includes('/tx-1/')) return answer({ message: 'gone' }, 404);
                    if (url.includes('qonto')) return answer({});
                    const one = /\/api\/documents\/(\d+)\//.exec(url);
                    if (one) return answer(DOCS.find((d) => d.id === Number(one[1])));
                    return answer({ count: DOCS.length, next: null, results: DOCS });
                }),
            );
        });
        afterEach(() => {
            vi.unstubAllGlobals();
            vi.unstubAllEnvs();
            if (workspace === undefined) delete process.env.STEUER_WORKSPACE;
            else process.env.STEUER_WORKSPACE = workspace;
            rmSync(dir, { recursive: true, force: true });
        });

        await it('lists what it would upload, and writes nothing', async () => {
            const result = await push({ all: true, dryRun: true, settledTo: '2026-03-31' });
            expect(result.details.map((d) => [d.documentId, d.outcome])).toStrictEqual([
                [1, 'would_upload'],
                [4, 'would_upload'],
            ]);
            expect(result.uploaded).toBe(0);
            expect(writes).toStrictEqual([]);
        });

        await it('goes on after a document that fails', async () => {
            const result = await push({ all: true, limit: 2 });
            expect(result.details.map((d) => [d.documentId, d.outcome])).toStrictEqual([
                [1, 'error'],
                [4, 'uploaded'],
            ]);
            expect([result.uploaded, result.errors]).toStrictEqual([1, 1]);
        });

        await it('takes one document or all, and offers the bulk run to no agent', async () => {
            expect(() => push({})).toThrow(/paperlessDocumentId/);
            expect(() => push({ paperlessDocumentId: 1, limit: 3 })).toThrow(/go with all/);
            expect(() => push({ paperlessDocumentId: 1, all: true })).toThrow(/either one document/);
            expect(CATALOG.push_document_to_qonto.agentOmittedFields).toContain('all');
            expect(writes).toStrictEqual([]);
        });
    });
};
