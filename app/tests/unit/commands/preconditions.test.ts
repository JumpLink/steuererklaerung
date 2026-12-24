/**
 * ADR 0006 step 1c: the preconditions of a command (point 7).
 *
 * The claim under test is not "the command failed" — a failed write fails in many ways. The claim
 * is that a command whose row changed does NOT RUN: nothing is written, the journal says
 * `conflict`, and the answer carries the CURRENT row so the caller can see what it collided with.
 *
 * A temp ledger and real rows throughout — the conflict is observed, not simulated.
 */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

import {
    listCommands,
    migrate,
    openLedger,
    rowHash,
    upsertContact,
    type LedgerDatabase,
} from '@steuererklaerung/store';

import { executeCommand } from '../../../src/core/commands/execute.ts';
import { FIRST_EPOCH } from '../../../src/core/vault/state.ts';
import { uuidv7 } from '../../../src/core/commands/envelope.ts';
import { clearActions, defineAction, registerAction } from '../../../src/core/commands/registry.ts';
import { resetDeviceIdCache } from '../../../src/core/commands/device.ts';
import { withLedger } from '../../../src/core/actions/ledger-scope.ts';

const AT = '2026-12-10T10:00:00.000Z';

export default async () => {
    await describe('command preconditions', async () => {
        let dir = '';
        let dbPath = '';

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'command-pre-'));
            dbPath = join(dir, 'ledger.db');
            resetDeviceIdCache();
            clearActions();
        });
        afterEach(() => {
            rmSync(dir, { recursive: true, force: true });
            clearActions();
        });

        const deps = () => ({ dbPath, device: 'device-test', now: () => new Date(AT) });

        const envelope = (action: string, input: unknown = {}, preconditions?: unknown) => ({
            id: uuidv7(new Date(AT)),
            device: 'device-test',
            epoch: FIRST_EPOCH,
            action,
            schema: 1,
            input,
            origin: 'mcp' as const,
            preconditions: preconditions as never,
            createdAt: AT,
        });

        function readJournal() {
            const db = openLedger(dbPath);
            try {
                migrate(db);
                return listCommands(db, { limit: 100 });
            } finally {
                db.close();
            }
        }

        /** The contact's name as it is stored now. */
        function contactName(id = 'c1'): string | null {
            const db = openLedger(dbPath);
            try {
                migrate(db);
                const row = db.prepare('SELECT name FROM contacts WHERE id = ?').get(id) as
                    | { name: string | null }
                    | undefined;
                return row?.name ?? null;
            } finally {
                db.close();
            }
        }

        /** A local action that writes the contact's name — the write the precondition guards. */
        function renameContact() {
            return defineAction({
                name: 'kontakt_umbenennen',
                schemaVersion: 1,
                description: 'A test action.',
                input: z.object({ id: z.string(), name: z.string() }),
                effects: 'local',
                run: (input: { id: string; name: string }) =>
                    withLedger((db) => {
                        db.prepare('UPDATE contacts SET name = ?, updated_at = ? WHERE id = ?').run(
                            input.name,
                            AT,
                            input.id,
                        );
                        return { renamed: input.id };
                    }),
            });
        }

        /** An action that always counts how often it ran. */
        function countingAction(name: string, effects: 'local' | 'external' = 'local') {
            let ran = 0;
            const action = defineAction({
                name,
                schemaVersion: 1,
                description: 'A test action.',
                input: z.object({ id: z.string() }),
                effects,
                run: (input: { id: string }) => {
                    ran++;
                    return { ran, id: input.id };
                },
            });
            return { action, calls: () => ran };
        }

        function seedContact(name = 'Muster GmbH'): void {
            const db = openLedger(dbPath);
            try {
                migrate(db);
                upsertContact(db, { id: 'c1', entityId: 'gbr', kind: 'company', name }, AT);
            } finally {
                db.close();
            }
        }

        await it('accepts a command whose precondition still holds', async () => {
            seedContact();
            registerAction(renameContact());
            const db = openLedger(dbPath);
            let hash: string;
            try {
                migrate(db);
                hash = hashOfRow(db, 'contacts', 'c1');
            } finally {
                db.close();
            }

            const result = await executeCommand(
                envelope('kontakt_umbenennen', { id: 'c1', name: 'Neuer Name' }, [
                    { table: 'contacts', key: 'c1', hash },
                ]),
                deps(),
            );

            expect(result.entry.status).toBe('accepted');
            expect(contactName()).toBe('Neuer Name');
            expect(readJournal()[0].status).toBe('accepted');
        });

        await it('refuses a command whose row changed, runs nothing and journals a conflict', async () => {
            seedContact();
            const { action, calls } = countingAction('kontakt_umbenennen');
            registerAction(action);

            // The caller read the row and saw THIS hash; the row has changed since.
            const result = await executeCommand(
                envelope('kontakt_umbenennen', { id: 'c1' }, [
                    { table: 'contacts', key: 'c1', hash: 'ein-veralteter-hash' },
                ]),
                deps(),
            );

            expect(calls()).toBe(0);
            expect(result.entry.status).toBe('conflict');
            expect(readJournal()[0].status).toBe('conflict');
        });

        await it('writes nothing at all when a precondition conflicts', async () => {
            seedContact();
            registerAction(renameContact());
            await executeCommand(
                envelope('kontakt_umbenennen', { id: 'c1', name: 'Neuer Name' }, [
                    { table: 'contacts', key: 'c1', hash: 'ein-veralteter-hash' },
                ]),
                deps(),
            );
            expect(contactName()).toBe('Muster GmbH');
        });

        await it('answers a conflict with the current row', async () => {
            seedContact('Muster GmbH');
            registerAction(renameContact());
            const result = await executeCommand(
                envelope('kontakt_umbenennen', { id: 'c1', name: 'Neuer Name' }, [
                    { table: 'contacts', key: 'c1', hash: 'ein-veralteter-hash' },
                ]),
                deps(),
            );

            const answer = result.answer as { conflict: Array<Record<string, unknown>> };
            expect(Array.isArray(answer.conflict)).toBe(true);
            expect(answer.conflict.length).toBe(1);
            expect(answer.conflict[0].table).toBe('contacts');
            expect(answer.conflict[0].key).toBe('c1');
            expect(answer.conflict[0].expected).toBe('ein-veralteter-hash');
            expect(answer.conflict[0].actual).not.toBe('ein-veralteter-hash');
            // The CURRENT row travels with the conflict.
            expect((answer.conflict[0].row as { name: string }).name).toBe('Muster GmbH');
        });

        await it('refuses a command that expects a row to not exist when the row exists', async () => {
            seedContact();
            const { action, calls } = countingAction('kontakt_anlegen');
            registerAction(action);

            const result = await executeCommand(
                envelope('kontakt_anlegen', { id: 'c1' }, [{ table: 'contacts', key: 'c1', hash: null }]),
                deps(),
            );

            expect(calls()).toBe(0);
            expect(result.entry.status).toBe('conflict');
            const answer = result.answer as { conflict: Array<Record<string, unknown>> };
            expect(answer.conflict[0].expected).toBeNull();
            expect(answer.conflict[0].actual).not.toBeNull();
        });

        await it('accepts a command that expects a row to not exist when it does not exist', async () => {
            const { action, calls } = countingAction('kontakt_anlegen');
            registerAction(action);

            const result = await executeCommand(
                envelope('kontakt_anlegen', { id: 'neu' }, [{ table: 'contacts', key: 'neu', hash: null }]),
                deps(),
            );

            expect(calls()).toBe(1);
            expect(result.entry.status).toBe('accepted');
        });

        await it('rejects a command with a precondition on a table without a row hash', async () => {
            const { action, calls } = countingAction('kontakt_anlegen');
            registerAction(action);

            const result = await executeCommand(
                envelope('kontakt_anlegen', { id: 'c1' }, [{ table: 'transactions', key: 'c1', hash: 'egal' }]),
                deps(),
            );

            expect(calls()).toBe(0);
            expect(result.entry.status).toBe('rejected');
            expect(readJournal()[0].status).toBe('rejected');
        });

        await it('answers a replayed conflicted command with the stored conflict', async () => {
            seedContact();
            const { action, calls } = countingAction('kontakt_anlegen');
            registerAction(action);

            const env = envelope('kontakt_anlegen', { id: 'c1' }, [
                { table: 'contacts', key: 'c1', hash: 'ein-veralteter-hash' },
            ]);
            const first = await executeCommand(env, deps());
            expect(first.entry.status).toBe('conflict');
            expect(calls()).toBe(0);

            // The SAME command id again: the stored answer comes back, nothing runs.
            const second = await executeCommand(env, deps());
            expect(second.replayed).toBe(true);
            expect(second.entry.status).toBe('conflict');
            expect(second.answer).toStrictEqual(first.answer);
            expect(calls()).toBe(0);
            expect(readJournal().length).toBe(1);
        });

        await it('checks the preconditions of an external action before it runs', async () => {
            seedContact();
            const { action, calls } = countingAction('externer_schritt', 'external');
            registerAction(action);

            const result = await executeCommand(
                envelope('externer_schritt', { id: 'c1' }, [
                    { table: 'contacts', key: 'c1', hash: 'ein-veralteter-hash' },
                ]),
                deps(),
            );

            expect(calls()).toBe(0);
            expect(result.entry.status).toBe('conflict');
            expect(readJournal()[0].status).toBe('conflict');
        });

        await it('runs an external action whose precondition still holds', async () => {
            seedContact();
            const { action, calls } = countingAction('externer_schritt', 'external');
            registerAction(action);

            const db = openLedger(dbPath);
            let hash: string;
            try {
                migrate(db);
                hash = hashOfRow(db, 'contacts', 'c1');
            } finally {
                db.close();
            }

            const result = await executeCommand(
                envelope('externer_schritt', { id: 'c1' }, [{ table: 'contacts', key: 'c1', hash }]),
                deps(),
            );

            expect(calls()).toBe(1);
            expect(result.entry.status).toBe('accepted');
        });
    });
};

/** The hash of the row, computed the way the store does — through the store's own function. */
function hashOfRow(db: LedgerDatabase, table: string, key: string): string {
    const hash = rowHash(db, table, key);
    if (!hash) throw new Error('the row has no hash');
    return hash;
}
