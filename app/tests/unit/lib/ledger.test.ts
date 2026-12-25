import { describe, it, expect } from '@gjsify/unit';
import {
    openLedger,
    migrate,
    schemaVersion,
    SCHEMA_VERSION,
    entityForAccountKey,
    ledgerEntityForWorkspaceEntity,
    type UnifiedTransaction,
} from '@steuererklaerung/store';
import {
    importTransactions,
    ledgerStatus,
    seedChartOfAccounts,
    seedEntities,
    upsertAccounts,
} from '../../../src/core/lib/ledger/seed.ts';

function tx(over: Partial<UnifiedTransaction>): UnifiedTransaction {
    return { id: 'x', source: 'camt', accountKey: 'camt:DE15', bookingDate: '2025-01-01', amount: -10, currency: 'EUR', ...over };
}

export default async () => {
    await describe('ledger', async () => {
        await it('maps account keys to their entity', async () => {
            expect(entityForAccountKey('camt:DE89370400440532013000')).toBe('artcode');
            expect(entityForAccountKey('qonto:01234567')).toBe('jumplink');
            expect(entityForAccountKey('fints:musterbank-privat:1234567890')).toBe('private');
            expect(entityForAccountKey('weird:x')).toBeNull();
        });

        await it('maps workspace entity ids to ledger entities', async () => {
            expect(ledgerEntityForWorkspaceEntity('gbr')).toBe('artcode');
            expect(ledgerEntityForWorkspaceEntity('jumplink')).toBe('jumplink');
            expect(ledgerEntityForWorkspaceEntity('privat')).toBe('private');
            // A ledger id passes through unchanged; unknown ids mean "no ledger entity".
            expect(ledgerEntityForWorkspaceEntity('artcode')).toBe('artcode');
            expect(ledgerEntityForWorkspaceEntity('unknown')).toBeNull();
        });

        await it('gives every document of a v31 ledger its entity, with all details and links', async () => {
            const db = openLedger(':memory:');
            migrate(db);
            // Back to the shape of v31, where a file belonged to one entity.
            for (const stmt of [
                'DROP TABLE document_links',
                'DROP TABLE documents',
                `CREATE TABLE documents (
                   id TEXT PRIMARY KEY, entity_id TEXT NOT NULL, title TEXT, correspondent TEXT, document_type TEXT,
                   direction TEXT, created TEXT, added TEXT, filename TEXT NOT NULL, mime_type TEXT,
                   size_bytes INTEGER NOT NULL DEFAULT 0, file_path TEXT NOT NULL, invoice_number TEXT, net REAL,
                   gross REAL, vat REAL, tags TEXT, ai_extracted_at TEXT, note TEXT, created_by TEXT)`,
                ...[
                    'invoice_kind TEXT',
                    'invoice_kind_reason TEXT',
                    'category TEXT',
                    'rule_origin TEXT',
                    'origin TEXT',
                    'payment_status TEXT',
                    'due_date TEXT',
                    'amount_to_pay REAL',
                ].map((column) => `ALTER TABLE documents ADD COLUMN ${column}`),
                'CREATE INDEX idx_doc_entity ON documents(entity_id)',
                `CREATE TABLE document_links (
                   document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
                   tx_id TEXT NOT NULL, PRIMARY KEY (document_id, tx_id))`,
                `INSERT INTO documents VALUES ('d1', 'gbr', 't', 'c', 'dt', 'incoming', '2025-01-01', '2025-01-02', 'f.pdf',
                   'application/pdf', 7, '/f', 'n', 1.5, 2.5, 1, '["x"]', 'at', 'note', 'by', 'k', 'kr', 'cat', 'r', 'o',
                   'offen', '2025-02-01', 3.5)`,
                `INSERT INTO documents (id, entity_id, filename, file_path) VALUES ('d2', 'privat', 'g', '/g')`,
                `INSERT INTO document_links VALUES ('d1', 'tx1'), ('d1', 'tx2'), ('d2', 'tx3')`,
                `UPDATE schema_meta SET value = '31' WHERE key = 'schema_version'`,
            ])
                db.exec(stmt);
            const all = (sql: string) => db.prepare(sql).all().map((row) => ({ ...(row as object) }));
            const before = all('SELECT * FROM documents ORDER BY id');

            migrate(db);
            expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
            expect(all('SELECT * FROM documents ORDER BY id')).toStrictEqual(before);
            const links = all('SELECT document_id, entity_id, tx_id FROM document_links ORDER BY tx_id');
            expect(links).toStrictEqual([
                { document_id: 'd1', entity_id: 'gbr', tx_id: 'tx1' },
                { document_id: 'd1', entity_id: 'gbr', tx_id: 'tx2' },
                { document_id: 'd2', entity_id: 'privat', tx_id: 'tx3' },
            ]);
            expect(all('PRAGMA foreign_key_check')).toStrictEqual([]);
            expect(all("SELECT name FROM sqlite_master WHERE name LIKE '%v31%'")).toStrictEqual([]);

            // An older app that still runs fails loudly instead of losing the link.
            expect(() =>
                db.exec("INSERT OR IGNORE INTO document_links (document_id, tx_id) VALUES ('d1', 'tx9')"),
            ).toThrow(/FOREIGN KEY/);

            // A second process that runs the same step must not hand links to the wrong entity.
            db.exec("INSERT INTO documents (id, entity_id, filename, file_path) VALUES ('d1', 'privat', 'f', '/f')");
            db.exec("UPDATE schema_meta SET value = '31' WHERE key = 'schema_version'");
            migrate(db);
            expect(all('SELECT document_id, entity_id, tx_id FROM document_links ORDER BY tx_id')).toStrictEqual(links);
            db.close();
        });

        await it('migrates, seeds master data, and imports RAW transactions idempotently', async () => {
            const db = openLedger(':memory:');
            migrate(db);
            expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
            // Re-running migrate on an up-to-date database is a no-op (idempotent baseline).
            migrate(db);
            expect(schemaVersion(db)).toBe(SCHEMA_VERSION);

            seedEntities(db);
            expect(seedChartOfAccounts(db)).toBeGreaterThanOrEqual(30);

            const txs = [
                tx({ id: 'a', accountKey: 'camt:DE15', amount: -10, bookingDate: '2025-01-02' }),
                tx({ id: 'b', accountKey: 'camt:DE15', amount: 1190, bookingDate: '2025-03-01' }),
                tx({ id: 'c', accountKey: 'qonto:019a', source: 'qonto', amount: -5, bookingDate: '2025-02-01' }),
            ];
            expect(upsertAccounts(db, txs)).toBe(2);

            expect(importTransactions(db, txs, '2026-06-18T00:00:00Z')).toStrictEqual({ added: 3, updated: 0 });
            // Re-importing the same data changes nothing new (idempotent upsert).
            expect(importTransactions(db, txs, '2026-06-18T00:00:00Z')).toStrictEqual({ added: 0, updated: 3 });

            const s = ledgerStatus(db, ':memory:');
            expect(s.transactions).toBe(3);
            expect(s.entities).toBe(3);
            expect(s.accounts).toBe(2);
            expect(s.classifications).toBe(0); // decision layer stays empty/open

            const artcode = s.byAccount.find((a) => a.accountKey === 'camt:DE15');
            expect(artcode?.entityId).toBe('artcode');
            expect(artcode?.count).toBe(2);
            expect(artcode?.from).toBe('2025-01-02');
            expect(artcode?.to).toBe('2025-03-01');
            db.close();
        });

        await it('enforces foreign keys (transaction needs a known account)', async () => {
            const db = openLedger(':memory:');
            migrate(db);
            seedEntities(db);
            // No accounts seeded → importing must fail rather than orphan the row.
            expect(() => importTransactions(db, [tx({ id: 'z' })], '2026-06-18T00:00:00Z')).toThrow();
            expect(ledgerStatus(db, ':memory:').transactions).toBe(0);
            db.close();
        });
    });

};
