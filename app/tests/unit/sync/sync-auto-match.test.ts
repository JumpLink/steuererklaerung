/**
 * The automatic run of `sync match-qonto-paperless` — the core function behind the CLI's
 * `--auto` mode and behind the catalog action.
 *
 * The tests stub the network (Paperless and Qonto) and assert what the run does:
 *
 *   - an unmatched attachment is IMPORTED (uploaded) and reported;
 *   - a matched attachment with a pending update gets the Qonto metadata;
 *   - an attachment whose amount does NOT match the document is SKIPPED (the wrong link would
 *     overwrite a correct one);
 *   - a failure on one attachment does not abort the run — it is counted and reported;
 *   - the dry run writes NOTHING.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from '@gjsify/unit';

import {
    runAutoMatch,
    getImportBlockReason,
    shouldSkipLinkBecauseAmountMismatch,
} from '../../../src/core/actions/sync/auto-match.ts';
import type {
    MatchQontoPaperlessReport,
    TransactionMatchItem,
} from '../../../src/core/actions/sync/match-qonto-paperless.ts';
import { DEFAULT_SYNC_CONFIG, type SyncConfig } from '../../../src/core/config/schema/paperless.ts';

/** A sync config with the IDs the import needs. */
const CONFIG: SyncConfig = {
    ...DEFAULT_SYNC_CONFIG,
    document_type_ids: { incoming_invoice: 11, outgoing_invoice: 12 },
    custom_field_ids: {
        ...DEFAULT_SYNC_CONFIG.custom_field_ids,
        qonto_transaction_id: 101,
        qonto_attachment_id: 102,
        qonto_transaction_amount: 103,
        qonto_settled_at: 104,
        qonto_currency: 105,
        qonto_label: 106,
        qonto_reference: 107,
        qonto_vat_amount: 108,
        total_gross: 109,
    },
    tag_ids: { ...DEFAULT_SYNC_CONFIG.tag_ids, qonto_import: 201 },
};

/** A transaction with one attachment, matched (update pending) or unmatched. */
function tx(over: Partial<TransactionMatchItem> = {}): TransactionMatchItem {
    return {
        transaction_id: 'tx-1',
        emitted_at: '2026-03-01T10:00:00Z',
        settled_at: '2026-03-02',
        amount_cents: 11900,
        amount_currency: 'EUR',
        side: 'credit',
        label: 'Muster GmbH',
        reference: 'RE-1',
        vat_amount: 19,
        attachment_ids: ['att-1'],
        attachments: [],
        ...over,
    };
}

/** What the fake fetch answers with — the parts of `Response` the clients use. */
interface FakeResponse {
    ok: boolean;
    status: number;
    text: () => Promise<string>;
    json?: () => Promise<unknown>;
    arrayBuffer?: () => Promise<ArrayBuffer>;
}

/** A report with one transaction and one attachment. */
function report(attachment: TransactionMatchItem['attachments'][0]): MatchQontoPaperlessReport {
    return { transactions: [tx({ attachments: [attachment] })] };
}

const MATCHED = {
    attachment_id: 'att-1',
    file_name: 'rechnung.pdf',
    matched: true,
    candidates: [
        {
            id: 42,
            original_file_name: 'rechnung.pdf',
            created: '2026-03-01',
            needsUpdate: true,
            needsLink: false,
            score: 1,
        },
    ],
} as unknown as TransactionMatchItem['attachments'][0];

const UNMATCHED = {
    attachment_id: 'att-1',
    file_name: 'rechnung.pdf',
    matched: false,
    candidates: [],
} as unknown as TransactionMatchItem['attachments'][0];

export default async () => {
    await describe('runAutoMatch (core)', async () => {
        let calls: { method: string; url: string }[];
        /** The gross amount the fake document carries; null = no amount at all. */
        let docGross: string | null;
        /** What the upload returns. */
        let uploadFails = false;
        /** The env the Paperless client reads its endpoint from (restored afterwards). */
        let baseUrl: string | undefined;
        let apiToken: string | undefined;

        beforeEach(() => {
            calls = [];
            docGross = 'EUR 119.00';
            uploadFails = false;
            baseUrl = process.env.PAPERLESS_BASE_URL;
            apiToken = process.env.PAPERLESS_API_TOKEN;
            process.env.PAPERLESS_BASE_URL = 'https://paperless.example.invalid';
            process.env.PAPERLESS_API_TOKEN = 'demo-token';
            // The Qonto client wants its credentials before it fetches the attachment.
            vi.stubEnv('QONTO_ENV', 'production');
            vi.stubEnv('QONTO_SIGN_IN', 'org-id');
            vi.stubEnv('QONTO_SECRET_KEY', 'demo-secret');
            vi.stubGlobal(
                'fetch',
                vi.fn(async (url: string, init?: { method?: string }) => {
                    const u = String(url);
                    const method = init?.method ?? 'GET';
                    calls.push({ method, url: u });
                    const json = (body: unknown): FakeResponse => ({
                        ok: true,
                        status: 200,
                        text: async (): Promise<string> => JSON.stringify(body),
                        json: async (): Promise<unknown> => body,
                    });
                    // The binary download of the attachment (the Qonto file bytes).
                    if (u.includes('qonto.example.invalid/file')) {
                        return {
                            ok: true,
                            status: 200,
                            text: async (): Promise<string> => '',
                            arrayBuffer: async (): Promise<ArrayBuffer> =>
                                new Uint8Array([1, 2, 3, 4]).buffer as ArrayBuffer,
                        };
                    }
                    // The Qonto attachment metadata (and its short-lived download URL).
                    if (u.includes('/attachments/att-1')) {
                        return json({
                            attachment: {
                                id: 'att-1',
                                file_name: 'rechnung.pdf',
                                url: 'https://qonto.example.invalid/file',
                            },
                        });
                    }
                    if (u.includes('/api/documents/') && method === 'GET') {
                        return json({
                            id: 42,
                            title: 'rechnung.pdf',
                            custom_fields: docGross === null ? [] : [{ field: 109, value: docGross }],
                        });
                    }
                    if (u.includes('/api/tasks/')) {
                        return json([{ id: '7', status: 'SUCCESS', result: 'ok', related_document: 42 }]);
                    }
                    if (method === 'POST' && u.includes('/api/documents/post_document/')) {
                        if (uploadFails) {
                            return { ok: false, status: 500, text: async (): Promise<string> => 'upload failed' };
                        }
                        return json({ id: '7' });
                    }
                    return json({});
                }),
            );
        });

        afterEach(() => {
            vi.unstubAllGlobals();
            vi.unstubAllEnvs();
            if (baseUrl === undefined) delete process.env.PAPERLESS_BASE_URL;
            else process.env.PAPERLESS_BASE_URL = baseUrl;
            if (apiToken === undefined) delete process.env.PAPERLESS_API_TOKEN;
            else process.env.PAPERLESS_API_TOKEN = apiToken;
        });

        await it('imports an unmatched attachment and reports it', async () => {
            const result = await runAutoMatch(report(UNMATCHED), { config: CONFIG });

            expect(result.imported).toBe(1);
            expect(result.errors).toBe(0);
            expect(result.entries).toHaveLength(1);
            expect(result.entries[0].outcome).toBe('imported');
            expect(result.entries[0].transactionId).toBe('tx-1');
            expect(result.entries[0].attachmentId).toBe('att-1');
            // The upload really happened.
            expect(calls.some((c) => c.method === 'POST' && c.url.includes('post_document'))).toBe(true);
        });

        await it('updates a matched attachment with the Qonto metadata', async () => {
            const result = await runAutoMatch(report(MATCHED), { config: CONFIG });

            expect(result.updated).toBe(1);
            expect(result.errors).toBe(0);
            expect(result.entries[0].outcome).toBe('updated');
            expect(result.entries[0].documentId).toBe(42);
        });

        await it('skips a link whose amount does not match the document', async () => {
            // The document says 500.00 EUR, the transaction says 119.00 EUR.
            docGross = 'EUR 500.00';

            const result = await runAutoMatch(report(MATCHED), { config: CONFIG });

            expect(result.skipped).toBe(1);
            expect(result.updated).toBe(0);
            expect(result.entries[0].outcome).toBe('skipped');
            expect(result.entries[0].message).toContain('500.00');
            // Nothing was written.
            expect(calls.some((c) => c.method === 'POST')).toBe(false);
        });

        await it('counts an error and keeps going', async () => {
            uploadFails = true;

            const result = await runAutoMatch(report(UNMATCHED), { config: CONFIG });

            expect(result.errors).toBe(1);
            expect(result.imported).toBe(0);
            expect(result.entries[0].outcome).toBe('error');
            expect(result.entries[0].message).toContain('Import failed');
        });

        await it('writes nothing in the dry run', async () => {
            const result = await runAutoMatch(report(UNMATCHED), { config: CONFIG, dryRun: true });

            expect(result.imported).toBe(1);
            expect(result.entries[0].message).toContain('dry run');
            expect(calls.some((c) => c.method === 'POST')).toBe(false);
        });

        await it('refuses when the sync config lacks the custom-field IDs', async () => {
            const broken: SyncConfig = {
                ...CONFIG,
                custom_field_ids: { ...CONFIG.custom_field_ids, qonto_transaction_id: 0, qonto_attachment_id: 0 },
            };
            await expect(runAutoMatch(report(UNMATCHED), { config: broken })).rejects.toThrow(/setup-fields/);
        });
    });

    await describe('getImportBlockReason', async () => {
        await it('is silent with a complete config', () => {
            expect(getImportBlockReason(CONFIG)).toBeNull();
        });

        await it('names the missing custom-field IDs', () => {
            const broken: SyncConfig = {
                ...CONFIG,
                custom_field_ids: { ...CONFIG.custom_field_ids, qonto_transaction_id: 0, qonto_attachment_id: 0 },
            };
            expect(getImportBlockReason(broken)).toContain('Custom-Field-IDs');
        });

        await it('names the missing document-type IDs', () => {
            const broken: SyncConfig = {
                ...CONFIG,
                document_type_ids: { incoming_invoice: 0, outgoing_invoice: 0 },
            };
            expect(getImportBlockReason(broken)).toContain('Document-Type-IDs');
        });
    });

    await describe('shouldSkipLinkBecauseAmountMismatch', async () => {
        let baseUrl: string | undefined;
        let apiToken: string | undefined;

        beforeEach(() => {
            baseUrl = process.env.PAPERLESS_BASE_URL;
            apiToken = process.env.PAPERLESS_API_TOKEN;
            process.env.PAPERLESS_BASE_URL = 'https://paperless.example.invalid';
            process.env.PAPERLESS_API_TOKEN = 'demo-token';
            vi.stubGlobal(
                'fetch',
                vi.fn(async (): Promise<FakeResponse> => ({
                    ok: true,
                    status: 200,
                    text: async (): Promise<string> =>
                        JSON.stringify({ id: 42, custom_fields: [{ field: 109, value: 'EUR 119.00' }] }),
                    json: async (): Promise<unknown> => ({
                        id: 42,
                        custom_fields: [{ field: 109, value: 'EUR 119.00' }],
                    }),
                })),
            );
        });
        afterEach(() => {
            vi.unstubAllGlobals();
            if (baseUrl === undefined) delete process.env.PAPERLESS_BASE_URL;
            else process.env.PAPERLESS_BASE_URL = baseUrl;
            if (apiToken === undefined) delete process.env.PAPERLESS_API_TOKEN;
            else process.env.PAPERLESS_API_TOKEN = apiToken;
        });

        await it('does not skip when the amounts match', async () => {
            const res = await shouldSkipLinkBecauseAmountMismatch(42, 11900, 'EUR', CONFIG);
            expect(res.skip).toBe(false);
        });

        await it('skips when the amounts differ', async () => {
            const res = await shouldSkipLinkBecauseAmountMismatch(42, 50000, 'EUR', CONFIG);
            expect(res.skip).toBe(true);
            expect(res.reason).toContain('#42');
        });

        await it('does not skip a Sammelrechnung whose sum matches', async () => {
            const res = await shouldSkipLinkBecauseAmountMismatch(42, 5950, 'EUR', CONFIG, [
                { amount_cents: 5950, side: 'credit' },
                { amount_cents: 5950, side: 'credit' },
            ]);
            expect(res.skip).toBe(false);
        });

        await it('does not skip when the config has no gross-amount field', async () => {
            const noGross: SyncConfig = {
                ...CONFIG,
                custom_field_ids: { ...CONFIG.custom_field_ids, total_gross: 0 },
            };
            const res = await shouldSkipLinkBecauseAmountMismatch(42, 50000, 'EUR', noGross);
            expect(res.skip).toBe(false);
        });
    });
};
