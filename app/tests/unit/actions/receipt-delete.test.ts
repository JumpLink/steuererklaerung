/** Deleting a receipt: only one that nothing needs. */
import { afterEach, beforeEach, describe, expect, it, vi } from '@gjsify/unit';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { BuiltinDmsProvider, PaperlessDmsProvider, type DmsDocument, type DmsProvider } from '@steuererklaerung/dms';
import { ledgerDbPath, lockPeriod, migrate, openLedger, type LedgerDatabase } from '@steuererklaerung/store';

import { deleteReceipt } from '../../../src/core/actions/receipt-delete.ts';
import { DEFAULT_SYNC_CONFIG } from '../../../src/core/config/schema/paperless.ts';
import { seedEntities } from '../../../src/core/lib/ledger/seed.ts';

const AT = '2026-01-01T00:00:00.000Z';

export default async () => {
    await describe('deleteReceipt', async () => {
        let dir = '';
        let dms: BuiltinDmsProvider;
        let doc: DmsDocument;
        const sql = (run: (db: LedgerDatabase) => void) => {
            const db = openLedger(ledgerDbPath());
            run(db);
            db.close();
        };
        const files = () =>
            readdirSync(join(dir, 'documents'), { recursive: true }).filter((f) => String(f).endsWith('.pdf'));

        beforeEach(async () => {
            dir = mkdtempSync(join(tmpdir(), 'steuer-receipt-'));
            vi.stubEnv('TRANSACTIONS_DATA_DIR', dir);
            vi.stubEnv('LEDGER_DB_PATH', join(dir, 'ledger.db'));
            sql((db) => {
                migrate(db);
                seedEntities(db);
            });
            dms = new BuiltinDmsProvider('gbr');
            doc = await dms.store({ bytes: Buffer.from('%PDF-1.4 x'), filename: 'x.pdf', created: '2025-03-01' });
        });
        afterEach(async () => {
            vi.unstubAllGlobals();
            vi.unstubAllEnvs();
            rmSync(dir, { recursive: true, force: true });
        });

        await it('removes the row, the text and the file of a receipt nothing needs', async () => {
            await dms.setMetadata(doc.id, { ocrText: 'text' });
            expect(files().length).toBe(1);
            const result = await deleteReceipt(dms, 'gbr', doc.id);
            expect(result).toStrictEqual({ id: doc.id, title: 'x.pdf', restorable: false, keptBy: [] });
            expect(await dms.get(doc.id)).toBeNull();
            expect(files().length).toBe(0);
            sql((db) => {
                expect(db.prepare('SELECT 1 FROM document_ocr').get()).toBeUndefined();
                expect(db.prepare("SELECT 1 FROM audit_log WHERE action = 'dms_remove'").get()).toBeDefined();
            });
        });

        const refuses = async (why: string) => {
            await expect(deleteReceipt(dms, 'gbr', doc.id)).rejects.toThrow(why);
            expect(await dms.get(doc.id)).not.toBeNull();
            expect(files().length).toBe(1);
        };

        await it('keeps the receipt of a transaction until the link is gone', async () => {
            await dms.link(doc.id, 'tx-1');
            await refuses('belongs to a transaction');
            await dms.unlink(doc.id, 'tx-1');
            await deleteReceipt(dms, 'gbr', doc.id);
            expect(await dms.get(doc.id)).toBeNull();
        });

        await it('keeps what a tax return, a contract, an assessment or an invoice names', async () => {
            const uses: [string, string][] = [
                [
                    `INSERT INTO filing_documents (entity_id, kind, period, document_ref, created_at) VALUES ('gbr', 'ustva', '2025', ?, '${AT}')`,
                    'belongs to a tax return',
                ],
                [
                    `INSERT INTO contract_documents (contract_id, document_ref, role, linked_at) VALUES ('c', ?, 'contract', '${AT}')`,
                    'belongs to a contract',
                ],
                [
                    `INSERT INTO tax_assessments (entity_id, year, zve, document_ref, recorded_at, created_at) VALUES ('gbr', 2024, 1, ?, '${AT}', '${AT}')`,
                    'proof of a tax assessment',
                ],
                [
                    `INSERT INTO invoices (id, entity_id, dms, pdf_document_id, created_at, updated_at) VALUES ('i', 'gbr', 'builtin', ?, '${AT}', '${AT}')`,
                    'outgoing invoice',
                ],
            ];
            for (const [insert, why] of uses) {
                sql((db) => db.prepare(insert).run(doc.id));
                await refuses(why);
                sql((db) => {
                    for (const t of ['filing_documents', 'contract_documents', 'tax_assessments', 'invoices'])
                        db.prepare(`DELETE FROM ${t}`).run();
                });
            }
        });

        await it('keeps the receipts of a locked year', async () => {
            sql((db) => lockPeriod(db, 'artcode', 2025, AT));
            await refuses('The year 2025 is locked');
        });

        await it('does not touch the receipt of another entity', async () => {
            await expect(deleteReceipt(new BuiltinDmsProvider('privat'), 'privat', doc.id)).rejects.toThrow(
                'no receipt',
            );
            expect(existsSync(join(dir, 'documents'))).toBe(true);
            expect(await dms.get(doc.id)).not.toBeNull();
        });

        await it('takes a shared receipt out of one entity and deletes the file with the last one', async () => {
            const privat = new BuiltinDmsProvider('privat');
            await privat.store({ bytes: Buffer.from('%PDF-1.4 x'), filename: 'x.pdf', created: '2025-03-01' });
            // The year is locked for the GbR only: it keeps its receipt, and with it the file.
            sql((db) => lockPeriod(db, 'artcode', 2025, AT));
            await refuses('The year 2025 is locked');
            expect((await deleteReceipt(privat, 'privat', doc.id, true)).keptBy).toStrictEqual(['gbr']);
            expect(await privat.get(doc.id)).toBeNull();
            expect(await dms.get(doc.id)).not.toBeNull();
            expect(files().length).toBe(1);
        });

        await it('does not delete for good what the person was told another entity keeps', async () => {
            await expect(deleteReceipt(dms, 'gbr', doc.id, true)).rejects.toThrow('deleted for good');
            expect(files().length).toBe(1);
        });

        await it('asks only for the uses of the own entity, and of those that have no copy', async () => {
            const privat = new BuiltinDmsProvider('privat');
            await privat.store({ bytes: Buffer.from('%PDF-1.4 x'), filename: 'x.pdf', created: '2025-03-01' });
            const filingOf = (entity: string) =>
                sql((db) => {
                    db.prepare('DELETE FROM filing_documents').run();
                    db.prepare(
                        `INSERT INTO filing_documents (entity_id, kind, period, document_ref, created_at) VALUES (?, 'est', '2025', ?, '${AT}')`,
                    ).run(entity, doc.id);
                });
            filingOf('gbr');
            await refuses('belongs to a tax return');
            filingOf('jumplink'); // has no copy of its own, so it relies on this one
            await refuses('belongs to a tax return');
            filingOf('privat');
            expect((await deleteReceipt(dms, 'gbr', doc.id)).keptBy).toStrictEqual(['privat']);
        });

        await it('moves a Paperless document to its trash, unless a decision was read from it', async () => {
            const calls: string[] = [];
            vi.stubGlobal(
                'fetch',
                vi.fn(async (url: string, init?: { method?: string }) => {
                    calls.push(`${init?.method} ${new URL(url).pathname}`);
                    return { ok: true, status: 204, text: async () => '' };
                }),
            );
            const paperless = new PaperlessDmsProvider(DEFAULT_SYNC_CONFIG, {
                url: 'http://paperless.test',
                token: 't',
            });
            const provider: DmsProvider = {
                kind: 'paperless',
                list: async () => [],
                getFile: async () => null,
                get: async (id) => ({ ...doc, id, dms: 'paperless', linkedTxIds: [] }),
                remove: (id) => paperless.remove(id),
            };
            sql((db) => db.prepare("INSERT INTO classifications (transaction_id, document_id) VALUES ('t', 7)").run());
            await expect(deleteReceipt(provider, 'gbr', '7')).rejects.toThrow('belongs to a transaction');
            expect(calls).toStrictEqual([]);
            expect((await deleteReceipt(provider, 'gbr', '8')).restorable).toBe(true);
            expect(calls).toStrictEqual(['DELETE /api/documents/8/']);
        });
    });
};
