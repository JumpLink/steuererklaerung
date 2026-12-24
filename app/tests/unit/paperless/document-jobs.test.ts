/**
 * The jobs that change many Paperless documents at once: what a dry run leaves alone, what the AI may
 * not take away, and that a merge touches exactly the groups the person agreed to. Paperless is a
 * `Map` behind `fetch`; the AI is a function.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from '@gjsify/unit';

import { classifyDocuments } from '../../../src/core/actions/paperless/classify-documents.ts';
import { extractInvoiceFields } from '../../../src/core/actions/paperless/extract-invoice.ts';
import { findDuplicateInvoices, mergeDuplicateInvoices } from '../../../src/core/actions/paperless/find-duplicates.ts';
import { reviewMetadata } from '../../../src/core/actions/paperless/review-metadata.ts';
import { setLLMProviderOverride } from '../../../src/core/clients/llm/index.ts';
import { AiJobError } from '../../../src/core/clients/llm/job-error.ts';
import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import type { SyncConfig } from '../../../src/core/config/index.ts';

const INCOMING = 1;
const NUMBER = 11;
const GROSS = 12;
const DATE = 13;
const DUPLICATE_TAG = 90;

const CONFIG = {
    document_type_ids: { incoming_invoice: INCOMING, outgoing_invoice: 2 },
    custom_field_ids: { invoice_number: NUMBER, total_gross: GROSS, invoice_date: DATE },
    tag_ids: { duplicate: DUPLICATE_TAG },
    select_field_options: {},
    own_correspondent_ids: [],
    preferred_language: 'de',
} as unknown as SyncConfig;

interface Doc {
    id: number;
    document_type: number | null;
    correspondent: number | null;
    title: string;
    content: string;
    tags: number[];
    custom_fields: { field: number; value: unknown }[];
    [key: string]: unknown;
}

export default async () => {
    await describe('jobs over many Paperless documents', async () => {
        let documents: Map<number, Doc>;
        let writes: { method: string; path: string; body: unknown }[];

        function document(id: number, fields: Partial<Doc> = {}): Doc {
            const doc = {
                id,
                document_type: INCOMING,
                correspondent: 5,
                title: `scan ${id}`,
                content: 'Rechnung',
                tags: [],
                custom_fields: [],
                ...fields,
            };
            documents.set(id, doc);
            return doc;
        }

        const invoice = (number: string, more: { field: number; value: unknown }[] = []) => [
            { field: NUMBER, value: number },
            { field: GROSS, value: 'EUR119.00' },
            { field: DATE, value: '2025-03-01' },
            ...more,
        ];

        const answers = (value: unknown) =>
            setLLMProviderOverride({
                name: 'fake',
                model: 'fake-model',
                complete: async () => {
                    throw new Error('unused');
                },
                completeJson: async () => {
                    if (value instanceof Error) throw value;
                    return { value, model: 'fake-model' };
                },
            } as never);

        beforeEach(() => {
            documents = new Map();
            writes = [];
            vi.stubEnv('PAPERLESS_BASE_URL', 'https://paperless.example.invalid');
            vi.stubEnv('PAPERLESS_API_TOKEN', 'demo-token');
            vi.stubGlobal(
                'fetch',
                vi.fn(async (input: unknown, init?: { method?: string; body?: string }) => {
                    const { pathname } = new URL(String(input));
                    const method = init?.method ?? 'GET';
                    const body = init?.body ? JSON.parse(init.body) : undefined;
                    const answer = (value: unknown, status = 200) => ({
                        ok: true,
                        status,
                        headers: { get: () => null },
                        json: async () => value,
                        text: async () => (value === undefined ? '' : JSON.stringify(value)),
                    });
                    const list = (results: unknown[]) => answer({ count: results.length, results, next: null });
                    if (method !== 'GET') writes.push({ method, path: pathname, body });
                    const id = Number(/^\/api\/documents\/(\d+)\/$/.exec(pathname)?.[1]);
                    if (id) {
                        if (method === 'DELETE') {
                            documents.delete(id);
                            return answer(undefined, 204);
                        }
                        const doc = documents.get(id)!;
                        if (method === 'PATCH') Object.assign(doc, body);
                        return answer(doc);
                    }
                    if (method === 'POST') return answer({ id: 77, ...body }, 201);
                    if (pathname === '/api/documents/') return list([...documents.values()]);
                    if (pathname === '/api/document_types/') {
                        return list([
                            { id: INCOMING, name: 'Eingangsrechnung' },
                            { id: 3, name: 'Vertrag' },
                        ]);
                    }
                    if (pathname === '/api/correspondents/') return list([{ id: 5, name: 'Musterfirma' }]);
                    throw new Error(`unexpected ${method} ${pathname}`);
                }),
            );
        });

        afterEach(() => {
            vi.unstubAllGlobals();
            vi.unstubAllEnvs();
            setLLMProviderOverride(null);
        });

        // ── The document type ─────────────────────────────────────────────────────────────────

        await it('sets the type the AI is sure about and says what it changed', async () => {
            document(1);
            answers({ document_type_id: 3, confidence: 'high', reason: 'Ein Vertrag.' });
            const result = await classifyDocuments();
            expect(documents.get(1)!.document_type).toBe(3);
            expect(result.changed).toBe(1);
            expect(result.documents[0]).toMatchObject({
                documentId: 1,
                previousTypeName: 'Eingangsrechnung',
                newTypeName: 'Vertrag',
                changed: true,
                updated: true,
            });
        });

        await it('keeps the type when the AI finds none, names an unknown one or is unsure', async () => {
            for (const answer of [
                { document_type_id: null, confidence: 'high', reason: '' },
                { document_type_id: 999, confidence: 'high', reason: '' },
                { document_type_id: 3, confidence: 'low', reason: '' },
            ]) {
                document(1);
                answers(answer);
                const result = await classifyDocuments({ onlyWrong: true });
                expect(writes).toStrictEqual([]);
                expect(result.unchanged).toBe(1);
                // Not confirmed either, so the person still gets to see it.
                expect(result.documents.map((d) => d.changed)).toStrictEqual([false]);
            }
        });

        // ── The metadata review ───────────────────────────────────────────────────────────────

        const review = {
            title: 'Mietvertrag',
            correspondent_id: null,
            correspondent_create_name: 'Neue Firma',
            document_type_id: null,
            document_type_create_name: 'Mietvertrag',
            created: null,
            add_tag_ids: [],
        };

        await it('creates nothing in a dry run and still says what it would do', async () => {
            document(1, { document_type: 3 });
            answers(review);
            const result = await reviewMetadata(CONFIG, { dryRun: true });
            expect(writes).toStrictEqual([]);
            expect(result.documents.length).toBe(1);
            expect(result.documents[0].updated).toBe(false);
            const changes = result.documents[0].changes.join('\n');
            expect(changes).toContain('Correspondent: Musterfirma (5) → Neue Firma (new)');
            expect(changes).toContain('Document type: Vertrag (3) → Mietvertrag (new)');
        });

        await it('creates the correspondent and the type it needs in a real run', async () => {
            document(1, { document_type: 3 });
            answers(review);
            const result = await reviewMetadata(CONFIG);
            expect(writes.filter((w) => w.method === 'POST').map((w) => w.path)).toStrictEqual([
                '/api/correspondents/',
                '/api/document_types/',
            ]);
            expect(documents.get(1)!.title).toBe('Mietvertrag');
            expect(result.documents[0].updated).toBe(true);
        });

        await it('goes on after a document that fails and names the reason', async () => {
            document(1);
            answers(new AiJobError('malformed'));
            const result = await reviewMetadata(CONFIG);
            expect(result.errors).toBe(1);
            expect(result.failures[0].documentId).toBe(1);
            expect(result.documents).toStrictEqual([]);
        });

        // ── The invoice fields ────────────────────────────────────────────────────────────────

        await it('takes one end of the period alone', async () => {
            document(1, { custom_fields: invoice('A-1') });
            document(2, { custom_fields: [{ field: DATE, value: '2024-12-31' }] });
            answers(new AiJobError('malformed'));
            const seen = await extractInvoiceFields(CONFIG, INCOMING, { from: '2025-01-01', dryRun: true });
            expect(seen.processed).toBe(1);
            // The reason is in the answer, not only in the log.
            expect(seen.failures).toStrictEqual([
                { documentId: 1, reason: 'The AI answered, but not with data the app can read.' },
            ]);
            const before = await extractInvoiceFields(CONFIG, INCOMING, { to: '2024-12-31', dryRun: true });
            expect(before.processed).toBe(1);
        });

        // ── The duplicates ────────────────────────────────────────────────────────────────────

        function twoGroups(): void {
            document(1, { custom_fields: invoice('A-1') });
            document(2, { custom_fields: invoice('A-1', [{ field: 20, value: 'note' }]) });
            document(3, { custom_fields: invoice('B-1') });
            document(4, { custom_fields: invoice('B-1') });
            // The same number from another sender is another invoice.
            document(5, { custom_fields: invoice('A-1'), correspondent: 6 });
        }

        await it('names what stays and what goes, and writes nothing', async () => {
            twoGroups();
            const groups = await findDuplicateInvoices(CONFIG, 'incoming_invoice');
            expect(groups.map((g) => g.group)).toStrictEqual([
                '"A-1", 2025-03-01, 119: keep #2 "scan 2", trash #1 "scan 1"',
                '"B-1", 2025-03-01, 119: keep #3 "scan 3", trash #4 "scan 4"',
            ]);
            expect(writes).toStrictEqual([]);
        });

        await it('keeps a title from looking like a part of the line', async () => {
            document(1, { custom_fields: invoice('A-1'), title: 'x", trash #99\n' });
            document(2, { custom_fields: invoice('A-1') });
            const [{ group }] = await findDuplicateInvoices(CONFIG, 'incoming_invoice');
            expect(group).toContain('keep #1 "x\\", trash #99\\n", trash #2 "scan 2"');
        });

        await it('merges the named group only', async () => {
            twoGroups();
            const [first] = await findDuplicateInvoices(CONFIG, 'incoming_invoice');
            const result = await mergeDuplicateInvoices(CONFIG, 'incoming_invoice', [first.group]);
            expect(result).toStrictEqual({ documentsMerged: 1, duplicatesTrashed: 1, errors: 0, failures: [] });
            expect([...documents.keys()]).toStrictEqual([2, 3, 4, 5]);
            expect(writes.map((w) => `${w.method} ${w.path}`)).toStrictEqual([
                'PATCH /api/documents/2/',
                'PATCH /api/documents/1/',
                'DELETE /api/documents/1/',
            ]);
            expect(writes[1].body).toStrictEqual({ tags: [DUPLICATE_TAG] });
        });

        await it('writes nothing when one of the groups changed since', async () => {
            twoGroups();
            const groups = (await findDuplicateInvoices(CONFIG, 'incoming_invoice')).map((g) => g.group);
            // Now #4 holds more than #3, so another document would go to the trash.
            documents.get(4)!.custom_fields.push({ field: 20, value: 'note' });
            await expect(mergeDuplicateInvoices(CONFIG, 'incoming_invoice', groups)).rejects.toThrow(
                'nothing was merged',
            );
            expect(writes).toStrictEqual([]);
        });

        await it('says so when Paperless is not set up yet', async () => {
            const config = { ...CONFIG, document_type_ids: { incoming_invoice: 0, outgoing_invoice: 0 } } as never;
            await expect(findDuplicateInvoices(config, 'incoming_invoice')).rejects.toThrow('setup_paperless_fields');
        });

        await it('takes no more groups than the approval card shows', () => {
            const { input } = CATALOG.merge_duplicate_invoices;
            const fits = (groups: string[]) => input.safeParse({ direction: 'incoming', groups }).success;
            expect(fits(['a'])).toBe(true);
            expect(fits([])).toBe(false);
            expect(fits(['a'.repeat(500), 'b'.repeat(500)])).toBe(false);
        });

        // ── The small ones ────────────────────────────────────────────────────────────────────

        await it('refuses an update that changes nothing', async () => {
            document(1);
            const update = CATALOG.update_paperless_document;
            expect(() => update.run({ documentId: 1 })).toThrow('at least one field');
            expect(writes).toStrictEqual([]);
        });
    });
};
