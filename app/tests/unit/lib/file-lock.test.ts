/** Two programs on one file: neither takes back what the other one wrote. */
import { afterEach, beforeEach, describe, expect, it, vi } from '@gjsify/unit';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    loadAccount,
    readCursors,
    removeAccountData,
    updateCursor,
    upsertAccount,
    withFileLock,
    withStoreLock,
    type UnifiedTransaction,
} from '@steuererklaerung/store';

import { syncTransactions } from '../../../src/core/actions/transactions.ts';

const tx = (id: string) =>
    ({
        id,
        accountKey: 'qonto:a',
        source: 'qonto',
        bookingDate: '2025-01-01',
        amount: 1,
        currency: 'EUR',
    }) as UnifiedTransaction;

export default async () => {
    await describe('a file several programs write', async () => {
        let dir = '';
        beforeEach(async () => {
            dir = mkdtempSync(join(tmpdir(), 'steuer-lock-'));
            vi.stubEnv('TRANSACTIONS_DATA_DIR', dir);
        });
        afterEach(async () => {
            vi.unstubAllGlobals();
            vi.unstubAllEnvs();
            rmSync(dir, { recursive: true, force: true });
        });
        /** What another program does while it writes: hold the lock on a connection of its own. */
        const holdElsewhere = (name: string) => {
            const db = new DatabaseSync(join(dir, `.${name}.lock`));
            db.exec('PRAGMA busy_timeout = 20;');
            try {
                db.exec('BEGIN IMMEDIATE');
            } catch (err) {
                db.close();
                throw err;
            }
            return () => {
                db.exec('ROLLBACK');
                db.close();
            };
        };

        await it('does not write while another program does', async () => {
            const path = join(dir, 'x.json');
            const release = holdElsewhere('x.json');
            let ran = false;
            expect(() => withFileLock(path, () => (ran = true), 20)).toThrow('Another program is changing');
            expect(ran).toBe(false);
            release();
            expect(withFileLock(path, () => 'done', 20)).toBe('done');
        });

        await it('is free again after a failure, and does not wait for itself', async () => {
            const path = join(dir, 'x.json');
            expect(() =>
                withFileLock(path, () => {
                    throw new Error('broken');
                }),
            ).toThrow('broken');
            expect(withFileLock(path, () => withFileLock(path, () => 'inner', 20), 20)).toBe('inner');
            holdElsewhere('x.json')();
        });

        await it('holds one lock over reading, changing and storing the bookings', async () => {
            withStoreLock(() => {
                upsertAccount('qonto:a', [tx('1')]);
                expect(() => holdElsewhere('store')).toThrow();
            });
            holdElsewhere('store')();
            expect(loadAccount('qonto:a').size).toBe(1);
        });

        await it('sees what another program stored within the same tick of the clock', async () => {
            upsertAccount('qonto:a', [tx('1')]);
            const file = join(dir, 'qonto_a.ndjson');
            const { atime, mtime } = statSync(file);
            const both = `${readFileSync(file, 'utf-8')}${JSON.stringify(tx('2'))}\n`;
            // Every writer makes a new file; the one in between keeps the old inode from being reused.
            rmSync(file);
            writeFileSync(join(dir, 'in-between'), '');
            writeFileSync(file, both);
            utimesSync(file, atime, mtime);
            expect(upsertAccount('qonto:a', [tx('3')]).total).toBe(3);
        });

        await it('removes one account and leaves the others alone', async () => {
            updateCursor('qonto:a', { accountKey: 'qonto:a', source: 'qonto' });
            updateCursor('qonto:b', { accountKey: 'qonto:b', source: 'qonto' });
            upsertAccount('qonto:a', [tx('1')]);
            removeAccountData('qonto:a');
            expect(Object.keys(readCursors())).toStrictEqual(['qonto:b']);
            expect(existsSync(join(dir, 'qonto_a.ndjson'))).toBe(false);
        });

        await it('keeps what another program wrote while a sync waited for the bank', async () => {
            vi.stubEnv('QONTO_ENV', 'production');
            vi.stubEnv('QONTO_SIGN_IN', 'org');
            vi.stubEnv('QONTO_SECRET_KEY', 'demo');
            vi.stubEnv('QONTO_DEFAULT_BANK_ACCOUNT_ID', 'main');
            vi.stubGlobal(
                'fetch',
                vi.fn(async () => {
                    updateCursor('fints:other:1', { accountKey: 'fints:other:1', source: 'fints' });
                    const body = { transactions: [], meta: { total_pages: 1, current_page: 1 } };
                    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
                }),
            );
            const { reports } = await syncTransactions({ account: 'qonto' });
            expect(reports.map((r) => r.error)).toStrictEqual([undefined]);
            expect(Object.keys(readCursors()).sort()).toStrictEqual(['fints:other:1', 'qonto:main']);
        });
    });
};
