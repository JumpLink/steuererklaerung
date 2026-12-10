/**
 * The ledger's transaction nesting and its ambient scope (ADR 0006 step 1b).
 *
 * Two things are load-bearing and easy to get wrong:
 *
 *   - `db.isTransaction` decides whether a nested `withTransaction` is a SAVEPOINT or a second
 *     `BEGIN` — and SQLite rejects the second with "cannot start a transaction within a
 *     transaction". The property exists on `node:sqlite` and on gjsify's `@gjsify/sqlite`; this
 *     test reads it back, so a host that lost it fails here instead of at the first nested write.
 *   - The scope is a module-level variable, not an AsyncLocalStorage: gjsify's does not propagate
 *     across an `await` (gjsify/gjsify#2818). It is only safe because the command layer serialises
 *     commands — and the scope must therefore survive an `await` and be restored afterwards.
 */
import { describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    currentLedgerScope,
    migrate,
    openLedger,
    withLedger,
    withLedgerScope,
    withTransaction,
    withTransactionAsync,
} from '@steuererklaerung/store';

export default async () => {
    await describe('ledger transactions', async () => {
        let dir = '';
        let dbPath = '';

        const open = () => {
            const db = openLedger(dbPath);
            migrate(db);
            return db;
        };

        const rows = (db: ReturnType<typeof openLedger>): string[] =>
            (db.prepare('SELECT action FROM audit_log ORDER BY id').all() as Array<{ action: string }>).map(
                (r) => r.action,
            );

        // The setup runs before every test, so the temp dir exists.
        const prepare = async () => {
            dir = mkdtempSync(join(tmpdir(), 'ledger-tx-'));
            dbPath = join(dir, 'ledger.db');
        };

        await it('knows whether a transaction is open (no counter, no guessing)', async () => {
            await prepare();
            const db = open();
            try {
                const flag = (db as { isTransaction?: unknown }).isTransaction;
                // The property must EXIST — the fallback in the store assumes "a transaction is
                // open" and would turn every outermost transaction into a savepoint.
                expect(typeof flag).toBe('boolean');
                expect(flag).toBe(false);
                db.exec('BEGIN');
                expect((db as { isTransaction?: unknown }).isTransaction).toBe(true);
                db.exec('COMMIT');
                expect((db as { isTransaction?: unknown }).isTransaction).toBe(false);
            } finally {
                db.close();
                rmSync(dir, { recursive: true, force: true });
            }
        });

        await it('nests a transaction as a savepoint, so an inner failure keeps the outer writes', async () => {
            await prepare();
            const db = open();
            try {
                withTransaction(db, () => {
                    db.prepare('INSERT INTO audit_log(at, action, detail) VALUES(?, ?, ?)').run('now', 'outer', 'a');
                    // The inner one fails: only the inner write is discarded.
                    expect(() =>
                        withTransaction(db, () => {
                            db.prepare('INSERT INTO audit_log(at, action, detail) VALUES(?, ?, ?)').run(
                                'now',
                                'inner',
                                'b',
                            );
                            throw new Error('das Innere schief');
                        }),
                    ).toThrow('das Innere schief');
                    expect(rows(db)).toStrictEqual(['outer']);
                });
                expect(rows(db)).toStrictEqual(['outer']);
            } finally {
                db.close();
                rmSync(dir, { recursive: true, force: true });
            }
        });

        await it('rolls the outer transaction back when the outer one fails', async () => {
            await prepare();
            const db = open();
            try {
                expect(() =>
                    withTransaction(db, () => {
                        db.prepare('INSERT INTO audit_log(at, action, detail) VALUES(?, ?, ?)').run(
                            'now',
                            'outer',
                            'a',
                        );
                        throw new Error('das Äußere schief');
                    }),
                ).toThrow('das Äußere schief');
                expect(rows(db)).toStrictEqual([]);
            } finally {
                db.close();
                rmSync(dir, { recursive: true, force: true });
            }
        });

        await it('awaits inside a transaction without losing it', async () => {
            await prepare();
            const db = open();
            try {
                await withTransactionAsync(db, async () => {
                    db.prepare('INSERT INTO audit_log(at, action, detail) VALUES(?, ?, ?)').run('now', 'async', 'a');
                    await new Promise((resolve) => setTimeout(resolve, 5));
                    db.prepare('INSERT INTO audit_log(at, action, detail) VALUES(?, ?, ?)').run('now', 'async', 'b');
                });
                expect(rows(db)).toStrictEqual(['async', 'async']);
            } finally {
                db.close();
                rmSync(dir, { recursive: true, force: true });
            }
        });

        await it('keeps the scope across an await and restores it afterwards', async () => {
            await prepare();
            const db = open();
            try {
                expect(currentLedgerScope()).toBe(null);
                await withLedgerScope(db, async () => {
                    expect(currentLedgerScope()).toBe(db);
                    await new Promise((resolve) => setTimeout(resolve, 5));
                    // gjsify's AsyncLocalStorage would have lost it here (gjsify/gjsify#2818).
                    expect(currentLedgerScope()).toBe(db);
                });
                expect(currentLedgerScope()).toBe(null);
            } finally {
                db.close();
                rmSync(dir, { recursive: true, force: true });
            }
        });

        await it('restores the scope when the scoped function throws', async () => {
            await prepare();
            const db = open();
            try {
                expect(() =>
                    withLedgerScope(db, () => {
                        throw new Error('kaputt');
                    }),
                ).toThrow('kaputt');
                expect(currentLedgerScope()).toBe(null);
            } finally {
                db.close();
                rmSync(dir, { recursive: true, force: true });
            }
        });

        await it('gives the shared helper the scope’s db and does not close it', async () => {
            await prepare();
            const db = open();
            try {
                withLedgerScope(db, () => {
                    withLedger((inner) => {
                        expect(inner).toBe(db);
                        inner.prepare('INSERT INTO audit_log(at, action, detail) VALUES(?, ?, ?)').run(
                            'now',
                            'scoped',
                            'a',
                        );
                    });
                });
                // Still open — the scope's owner closes it, not the helper.
                expect(rows(db)).toStrictEqual(['scoped']);
                db.prepare('INSERT INTO audit_log(at, action, detail) VALUES(?, ?, ?)').run('now', 'after', 'b');
                expect(rows(db)).toStrictEqual(['scoped', 'after']);
            } finally {
                db.close();
                rmSync(dir, { recursive: true, force: true });
            }
        });

        await it('still commits on a host without isTransaction (the fallback counts)', async () => {
            await prepare();
            const db = open();
            // Hide the property, the way a host without it would look.
            Object.defineProperty(db, 'isTransaction', { value: undefined, configurable: true });
            try {
                withTransaction(db, () => {
                    db.prepare('INSERT INTO audit_log(at, action, detail) VALUES(?, ?, ?)').run(
                        'now',
                        'outer',
                        'a',
                    );
                    // The nested one is a savepoint: an inner failure keeps the outer write.
                    expect(() =>
                        withTransaction(db, () => {
                            db.prepare('INSERT INTO audit_log(at, action, detail) VALUES(?, ?, ?)').run(
                                'now',
                                'inner',
                                'b',
                            );
                            throw new Error('das Innere schief');
                        }),
                    ).toThrow('das Innere schief');
                });
                // The outer transaction COMMITTED — the fallback did not turn it into a savepoint.
                expect(rows(db)).toStrictEqual(['outer']);
            } finally {
                db.close();
                rmSync(dir, { recursive: true, force: true });
            }
        });
    });
};
