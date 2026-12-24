/**
 * ADR 0006 step 1b: an action's writes and its journal row commit in ONE transaction.
 *
 * The claim under test is not "the row is written" — it always was. The claim is that there is no
 * moment in between: a change without a trail, or a trail without a change. These tests use a temp
 * ledger and actions that write to a real table, so the rollback is observed, not simulated.
 */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

import { listCommands, migrate, openLedger, withLedgerScope, type LedgerDatabase } from '@steuererklaerung/store';

import { executeCommand } from '../../../src/core/commands/execute.ts';
import { FIRST_EPOCH } from '../../../src/core/vault/state.ts';
import { uuidv7 } from '../../../src/core/commands/envelope.ts';
import { clearActions, defineAction, registerAction } from '../../../src/core/commands/registry.ts';
import { resetDeviceIdCache } from '../../../src/core/commands/device.ts';
import { withLedger } from '../../../src/core/actions/ledger-scope.ts';

const AT = '2026-12-10T10:00:00.000Z';

export default async () => {
    await describe('command transaction', async () => {
        let dir = '';
        let dbPath = '';

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'command-tx-'));
            dbPath = join(dir, 'ledger.db');
            resetDeviceIdCache();
            clearActions();
        });
        afterEach(() => {
            rmSync(dir, { recursive: true, force: true });
            clearActions();
        });

        const deps = () => ({ dbPath, device: 'device-test', now: () => new Date(AT) });

        const envelope = (action: string, input: unknown = {}) => ({
            id: uuidv7(new Date(AT)),
            device: 'device-test',
            epoch: FIRST_EPOCH,
            action,
            schema: 1,
            input,
            origin: 'mcp' as const,
            createdAt: AT,
        });

        /** The rows of the audit log — the action's own writes. */
        function readLog(path = dbPath): Array<{ action: string; detail: string }> {
            const db = openLedger(path);
            try {
                migrate(db);
                return db.prepare('SELECT action, detail FROM audit_log ORDER BY id').all() as Array<{
                    action: string;
                    detail: string;
                }>;
            } finally {
                db.close();
            }
        }

        /** The journal's rows. */
        function readJournal(path = dbPath) {
            const db = openLedger(path);
            try {
                migrate(db);
                return listCommands(db, { limit: 100 });
            } finally {
                db.close();
            }
        }

        /** A local action that writes a row into `audit_log` through the shared `withLedger`. */
        function localWriter(name = 'test_write', detail = 'geschrieben') {
            return defineAction({
                name,
                schemaVersion: 1,
                description: 'A test action.',
                input: z.object({ value: z.number().optional() }),
                effects: 'local',
                run: (input: { value?: number }) =>
                    withLedger((db) => {
                        db.prepare('INSERT INTO audit_log(at, action, detail) VALUES(?, ?, ?)').run(AT, name, detail);
                        return { written: input.value ?? null };
                    }),
            });
        }

        await it('commits a local action’s write and its journal row together', async () => {
            registerAction(localWriter());
            const result = await executeCommand(envelope('test_write', { value: 3 }), deps());

            expect(result.entry.status).toBe('accepted');
            expect(readLog().length).toBe(1);
            expect(readJournal().length).toBe(1);
            expect(readJournal()[0].status).toBe('accepted');
        });

        await it('discards the write of a local action that throws, and journals it as rejected', async () => {
            registerAction(
                defineAction({
                    name: 'test_write',
                    description: 'A test action.',
                    schemaVersion: 1,
                    input: z.object({}),
                    effects: 'local',
                    run: () =>
                        withLedger((db) => {
                            db.prepare('INSERT INTO audit_log(at, action, detail) VALUES(?, ?, ?)').run(
                                AT,
                                'test_write',
                                'halb geschrieben',
                            );
                            throw new Error('der Lauf ist schiefgegangen');
                        }),
                }),
            );

            let message = '';
            try {
                await executeCommand(envelope('test_write'), deps());
            } catch (err) {
                message = (err as Error).message;
            }

            expect(message).toBe('der Lauf ist schiefgegangen');
            // The write is gone — the transaction rolled back.
            expect(readLog().length).toBe(0);
            // The trail is there: one rejected row, and NO accepted row.
            const rows = readJournal();
            expect(rows.length).toBe(1);
            expect(rows[0].status).toBe('rejected');
            expect(rows[0].answer).toBe('der Lauf ist schiefgegangen');
        });

        await it('keeps the write of a local action that answers isError, and journals it as rejected', async () => {
            registerAction(
                defineAction({
                    name: 'test_write',
                    description: 'A test action.',
                    schemaVersion: 1,
                    input: z.object({}),
                    effects: 'local',
                    rejection: (answer) =>
                        (answer as { isError?: boolean })?.isError ? 'das Tool meldete einen Fehler' : null,
                    run: () =>
                        withLedger((db) => {
                            db.prepare('INSERT INTO audit_log(at, action, detail) VALUES(?, ?, ?)').run(
                                AT,
                                'test_write',
                                'geschrieben',
                            );
                            return { isError: true, content: [{ type: 'text', text: 'Zeitraum festgeschrieben' }] };
                        }),
                }),
            );

            const result = await executeCommand(envelope('test_write'), deps());

            expect(result.entry.status).toBe('rejected');
            // The work was done — so the write stays.
            expect(readLog().length).toBe(1);
            const rows = readJournal();
            expect(rows.length).toBe(1);
            expect(rows[0].status).toBe('rejected');
        });

        await it('runs a nested transaction inside a scope and rolls back only the inner one', async () => {
            const db = openLedger(dbPath);
            try {
                migrate(db);
                const rows = () =>
                    db.prepare('SELECT action FROM audit_log ORDER BY id').all() as Array<{ action: string }>;

                db.exec('BEGIN');
                db.prepare('INSERT INTO audit_log(at, action, detail) VALUES(?, ?, ?)').run(AT, 'outer', 'a');
                // A nested withTransaction inside the open transaction: a savepoint.
                const nested = await import('@steuererklaerung/store');
                expect(() => {
                    nested.withTransaction(db, () => {
                        db.prepare('INSERT INTO audit_log(at, action, detail) VALUES(?, ?, ?)').run(AT, 'inner', 'b');
                        throw new Error('das Innere schief');
                    });
                }).toThrow('das Innere schief');
                // The inner write is gone, the outer one is still there.
                expect(rows().map((r) => r.action)).toStrictEqual(['outer']);
                db.exec('COMMIT');
                expect(rows().map((r) => r.action)).toStrictEqual(['outer']);
            } finally {
                db.close();
            }
        });

        await it('runs two commands one after the other, never overlapping', async () => {
            const order: string[] = [];
            registerAction(
                defineAction({
                    name: 'test_write',
                    description: 'A test action.',
                    schemaVersion: 1,
                    input: z.object({ value: z.number() }),
                    effects: 'external',
                    run: async (input: { value: number }) => {
                        order.push(`start-${input.value}`);
                        await new Promise((resolve) => setTimeout(resolve, 5));
                        order.push(`ende-${input.value}`);
                        return { value: input.value };
                    },
                }),
            );

            const first = executeCommand(envelope('test_write', { value: 1 }), deps());
            const second = executeCommand(envelope('test_write', { value: 2 }), deps());
            await Promise.all([first, second]);

            // The commands did not interleave: the second started only after the first ended.
            expect(order).toStrictEqual(['start-1', 'ende-1', 'start-2', 'ende-2']);
        });

        await it('lets other commands pass while one waits for the person', async () => {
            const order: string[] = [];
            let answer = () => {};
            const action = (name: string, run: () => Promise<unknown>, waitsForPerson?: boolean) =>
                registerAction(
                    defineAction({
                        name,
                        description: 'A test action.',
                        schemaVersion: 1,
                        input: z.object({}),
                        effects: 'external',
                        waitsForPerson,
                        run,
                    }),
                );
            action(
                'test_tan',
                () => new Promise<void>((resolve) => (answer = resolve)).then(() => order.push('tan')),
                true,
            );
            action('test_write', async () => order.push('write'));

            const waiting = executeCommand(envelope('test_tan', {}), deps());
            await executeCommand(envelope('test_write', {}), deps());
            answer();
            await waiting;
            expect(order).toStrictEqual(['write', 'tan']);
        });

        await it('does not let a failed command block the next one', async () => {
            let ran = 0;
            registerAction(
                defineAction({
                    name: 'test_write',
                    description: 'A test action.',
                    schemaVersion: 1,
                    input: z.object({ fail: z.boolean().optional() }),
                    effects: 'external',
                    run: (input: { fail?: boolean }) => {
                        ran++;
                        if (input.fail) throw new Error('kaputt');
                        return { ok: true };
                    },
                }),
            );

            const failing = executeCommand(envelope('test_write', { fail: true }), deps());
            const following = executeCommand(envelope('test_write', { fail: false }), deps());

            let failed = '';
            try {
                await failing;
            } catch (err) {
                failed = (err as Error).message;
            }
            expect(failed).toBe('kaputt');

            // The chain is not jammed: the next command ran.
            const result = await following;
            expect(result.entry.status).toBe('accepted');
            expect(ran).toBe(2);
        });

        await it('keeps the external action’s old order: the change first, the row after', async () => {
            const seen: string[] = [];
            registerAction(
                defineAction({
                    name: 'test_write',
                    description: 'A test action.',
                    schemaVersion: 1,
                    input: z.object({}),
                    effects: 'external',
                    run: async () => {
                        seen.push('aktion');
                        // The journal must NOT carry a row while the action is still running: an
                        // external action may hold a network call, and the row is written after.
                        seen.push(`journal:${readJournal().length}`);
                        return { ok: true };
                    },
                }),
            );

            await executeCommand(envelope('test_write'), deps());
            expect(seen).toStrictEqual(['aktion', 'journal:0']);
            expect(readJournal().length).toBe(1);
        });

        await it('does not close a scoped db inside the shared withLedger', async () => {
            const db = openLedger(dbPath);
            try {
                migrate(db);
                let closed = false;
                const original = db.close.bind(db);
                // The scope's db must survive the helper — the owner closes it.
                (db as unknown as { close: () => void }).close = () => {
                    closed = true;
                    original();
                };

                withLedgerScope(db, () => {
                    withLedger((inner) => {
                        expect(inner).toBe(db);
                    });
                });
                expect(closed).toBe(false);
                // Still usable — it was not closed under the helper's feet.
                db.prepare('INSERT INTO audit_log(at, action, detail) VALUES(?, ?, ?)').run(AT, 'x', 'y');
                expect(readLog().length).toBe(1);
            } finally {
                db.close();
            }
        });

        await it('gives the action the scoped db, not one of its own', async () => {
            let seen: LedgerDatabase | null = null;
            registerAction(
                defineAction({
                    name: 'test_write',
                    description: 'A test action.',
                    schemaVersion: 1,
                    input: z.object({}),
                    effects: 'local',
                    run: () =>
                        withLedger((db) => {
                            seen = db;
                            return { ok: true };
                        }),
                }),
            );
            await executeCommand(envelope('test_write'), deps());
            expect(seen).not.toBe(null);
            // The db the action used is closed now — the command layer closed it.
            expect(() => (seen as unknown as LedgerDatabase).prepare('SELECT 1')).toThrow();
        });
    });
};
