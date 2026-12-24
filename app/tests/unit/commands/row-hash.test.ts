/**
 * The row hash (ADR 0006 point 7, step 1c): the fingerprint a write's precondition compares.
 *
 * The claim under test is not "a hash exists" — any string would do. The claim is that the hash
 * is a FINGERPRINT OF THE STORED ROW: the same row always hashes the same, any change to any
 * column changes it, and a row that does not exist hashes to null — which means "the row must not
 * exist yet", not "no expectation".
 */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    HASHABLE_TABLES,
    UnknownHashableTableError,
    listContracts,
    listContacts,
    listFilings,
    migrate,
    openLedger,
    rowHash,
    rowState,
    saveContract,
    upsertContact,
    upsertFiling,
    type LedgerDatabase,
} from '@steuererklaerung/store';

const AT = '2026-12-10T10:00:00.000Z';

export default async () => {
    await describe('row hash', async () => {
        let dir = '';
        let dbPath = '';

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'row-hash-'));
            dbPath = join(dir, 'ledger.db');
        });
        afterEach(() => {
            rmSync(dir, { recursive: true, force: true });
        });

        function open(): LedgerDatabase {
            const db = openLedger(dbPath);
            migrate(db);
            return db;
        }

        function makeContact(db: LedgerDatabase, id = 'c1', name = 'Muster GmbH'): void {
            upsertContact(db, { id, entityId: 'gbr', kind: 'company', name }, AT);
        }

        function makeFiling(db: LedgerDatabase, period = '2026-Q2', note: string | null = null): void {
            upsertFiling(db, { entityId: 'gbr', kind: 'ustva', period, note }, AT);
        }

        await it('hashes the same row the same way every time', () => {
            const db = open();
            try {
                makeContact(db);
                const first = rowHash(db, 'contacts', 'c1');
                const second = rowHash(db, 'contacts', 'c1');
                expect(first).not.toBeNull();
                expect(second).toBe(first);
            } finally {
                db.close();
            }
        });

        await it('changes the hash when the row changes', () => {
            const db = open();
            try {
                makeContact(db);
                const before = rowHash(db, 'contacts', 'c1');
                upsertContact(db, { id: 'c1', entityId: 'gbr', kind: 'company', name: 'Andere GmbH' }, AT);
                const after = rowHash(db, 'contacts', 'c1');
                expect(after).not.toBe(before);
            } finally {
                db.close();
            }
        });

        await it('hashes a row that does not exist to null', () => {
            const db = open();
            try {
                expect(rowHash(db, 'contacts', 'gibt-es-nicht')).toBeNull();
            } finally {
                db.close();
            }
        });

        await it('hashes a filing by its composite key', () => {
            const db = open();
            try {
                makeFiling(db, '2026-Q2');
                const byKey = rowHash(db, 'filings', { entity_id: 'gbr', kind: 'ustva', period: '2026-Q2' });
                expect(byKey).not.toBeNull();
                // The same row, named by the wrong period, is a different row.
                expect(rowHash(db, 'filings', { entity_id: 'gbr', kind: 'ustva', period: '2026-Q3' })).toBeNull();
            } finally {
                db.close();
            }
        });

        await it('refuses a table without a row hash instead of hashing nothing', () => {
            const db = open();
            try {
                expect(() => rowHash(db, 'transactions', 'x')).toThrow(/cannot be hashed/);
                let thrown: unknown;
                try {
                    rowHash(db, 'transactions', 'x');
                } catch (err) {
                    thrown = err;
                }
                expect(thrown).toBeInstanceOf(UnknownHashableTableError);
            } finally {
                db.close();
            }
        });

        await it('refuses a composite key that names only some of its columns', () => {
            const db = open();
            try {
                expect(() => rowHash(db, 'filings', '2026-Q2')).toThrow(/composite key/);
            } finally {
                db.close();
            }
        });

        await it('carries the row itself next to the hash', () => {
            const db = open();
            try {
                makeContact(db);
                const state = rowState(db, 'contacts', 'c1');
                expect(state.hash).toBe(rowHash(db, 'contacts', 'c1'));
                expect(state.row).not.toBeNull();
                expect(state.row?.id).toBe('c1');
                expect(state.row?.name).toBe('Muster GmbH');
            } finally {
                db.close();
            }
        });

        await it('has no row and no hash for a row that does not exist', () => {
            const db = open();
            try {
                const state = rowState(db, 'contacts', 'gibt-es-nicht');
                expect(state.hash).toBeNull();
                expect(state.row).toBeNull();
            } finally {
                db.close();
            }
        });

        await it('names only tables whose rows are hashable', () => {
            expect(Object.keys(HASHABLE_TABLES).sort()).toStrictEqual([
                'contacts',
                'contracts',
                'filings',
                'invoices',
                'time_entries',
            ]);
            expect(HASHABLE_TABLES.contacts).toStrictEqual(['id']);
            expect(HASHABLE_TABLES.contracts).toStrictEqual(['id']);
            expect(HASHABLE_TABLES.filings).toStrictEqual(['entity_id', 'kind', 'period']);
        });

        await it('gives every row the store reads the hash of that row', () => {
            const db = open();
            try {
                makeContact(db);
                saveContract(db, { id: 'ct1', entityId: 'gbr', name: 'Miete' }, AT);
                makeFiling(db);

                const contact = listContacts(db, 'gbr')[0];
                expect(contact.rowHash).toBe(rowHash(db, 'contacts', contact.id));

                const contract = listContracts(db)[0];
                expect(contract.rowHash).toBe(rowHash(db, 'contracts', contract.id));

                const filing = listFilings(db)[0];
                expect(filing.rowHash).toBe(
                    rowHash(db, 'filings', {
                        entity_id: filing.entityId,
                        kind: filing.kind,
                        period: filing.period,
                    }),
                );
            } finally {
                db.close();
            }
        });
    });
};
