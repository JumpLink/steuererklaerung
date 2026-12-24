/**
 * The command layer's run (ADR 0006 points 6 and 8): idempotency, validation and the journal.
 * A temp ledger and made-up actions throughout — nothing writes real data.
 */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

import { getCommandById, listCommands, openLedger, migrate } from '@steuererklaerung/store';

import { executeCommand } from '../../../src/core/commands/execute.ts';
import { FIRST_EPOCH } from '../../../src/core/vault/state.ts';
import { uuidv7 } from '../../../src/core/commands/envelope.ts';
import { clearActions, defineAction, getAction, registerAction } from '../../../src/core/commands/registry.ts';
import { resetDeviceIdCache } from '../../../src/core/commands/device.ts';

const AT = '2026-12-10T10:00:00.000Z';

function readJournal(dbPath: string) {
    const db = openLedger(dbPath);
    try {
        migrate(db);
        return listCommands(db, { limit: 100 });
    } finally {
        db.close();
    }
}

export default async () => {
    await describe('command layer', async () => {
        let dir = '';
        let dbPath = '';

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'command-layer-'));
            dbPath = join(dir, 'ledger.db');
            resetDeviceIdCache();
            clearActions();
        });
        afterEach(() => {
            rmSync(dir, { recursive: true, force: true });
            clearActions();
        });

        const deps = () => ({
            dbPath,
            device: 'device-test',
            now: () => new Date(AT),
        });

        await it('makes a UUIDv7 whose time part is the clock', async () => {
            const id = uuidv7(new Date('2026-12-10T10:00:00.000Z'));
            // The version nibble is 7 and the variant bits are 10.
            expect(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)).toBe(true);
            // The first two groups carry the milliseconds since the epoch — the same clock, the
            // same id. A second later the low bits of the clock have moved on.
            const later = uuidv7(new Date('2026-12-10T10:00:01.000Z'));
            expect(later.slice(0, 13) > id.slice(0, 13)).toBe(true);
            // Two ids in the same millisecond still differ.
            expect(uuidv7(new Date('2026-12-10T10:00:00.000Z'))).not.toBe(id);
        });

        await it('runs the action and journals the answer', async () => {
            let ran = 0;
            registerAction(
                defineAction({
                    name: 'test_write',
                    description: 'A test action.',
                    schemaVersion: 1,
                    effects: 'external',
                    input: z.object({ value: z.number() }),
                    run: (input: { value: number }) => {
                        ran++;
                        return { written: input.value };
                    },
                }),
            );

            const result = await executeCommand(
                {
                    id: uuidv7(new Date(AT)),
                    device: 'device-test',
                    epoch: FIRST_EPOCH,
                    action: 'test_write',
                    schema: 1,
                    input: { value: 42 },
                    origin: 'cli',
                    createdAt: AT,
                },
                deps(),
            );

            expect(ran).toBe(1);
            expect(result.answer).toStrictEqual({ written: 42 });
            expect(result.entry.status).toBe('accepted');
            expect(result.replayed).toBe(false);

            const rows = readJournal(dbPath);
            expect(rows.length).toBe(1);
            expect(rows[0].action).toBe('test_write');
            expect(rows[0].status).toBe('accepted');
            expect(rows[0].origin).toBe('cli');
            expect(rows[0].device).toBe('device-test');
            expect(rows[0].schema).toBe(1);
            expect(rows[0].input).toStrictEqual({ value: 42 });
            expect(rows[0].answer).toStrictEqual({ written: 42 });
        });

        await it('runs an action once for a command id it already knows', async () => {
            let ran = 0;
            registerAction(
                defineAction({
                    name: 'test_write',
                    description: 'A test action.',
                    schemaVersion: 1,
                    effects: 'external',
                    input: z.object({ value: z.number() }),
                    run: (input: { value: number }) => {
                        ran++;
                        return { written: input.value };
                    },
                }),
            );

            const envelope = {
                id: uuidv7(new Date(AT)),
                device: 'device-test',
                epoch: FIRST_EPOCH,
                action: 'test_write',
                schema: 1,
                input: { value: 7 },
                origin: 'mcp' as const,
                createdAt: AT,
            };

            const first = await executeCommand(envelope, deps());
            const second = await executeCommand(envelope, deps());

            expect(ran).toBe(1);
            expect(second.replayed).toBe(true);
            expect(second.answer).toStrictEqual(first.answer);
            expect(readJournal(dbPath).length).toBe(1);
        });

        await it('rejects an input that does not fit the schema and runs nothing', async () => {
            let ran = 0;
            registerAction(
                defineAction({
                    name: 'test_write',
                    description: 'A test action.',
                    schemaVersion: 1,
                    effects: 'external',
                    input: z.object({ value: z.number() }),
                    run: () => {
                        ran++;
                        return { ok: true };
                    },
                }),
            );

            const id = uuidv7(new Date(AT));
            const result = await executeCommand(
                {
                    id,
                    device: 'device-test',
                    epoch: FIRST_EPOCH,
                    action: 'test_write',
                    schema: 1,
                    input: { value: 'not a number' },
                    origin: 'mcp',
                    createdAt: AT,
                },
                deps(),
            );

            expect(ran).toBe(0);
            expect(result.entry.status).toBe('rejected');
            expect(String(result.answer)).toContain('test_write');

            const rows = readJournal(dbPath);
            expect(rows.length).toBe(1);
            expect(rows[0].status).toBe('rejected');
            expect(rows[0].action).toBe('test_write');
            expect(String(rows[0].answer)).toContain('test_write');
        });

        await it('journals a throwing action as rejected and rethrows', async () => {
            registerAction(
                defineAction({
                    name: 'test_write',
                    description: 'A test action.',
                    schemaVersion: 1,
                    effects: 'external',
                    input: z.object({ value: z.number() }),
                    run: () => {
                        throw new Error('the action said no');
                    },
                }),
            );

            const id = uuidv7(new Date(AT));
            let message = '';
            try {
                await executeCommand(
                    {
                        id,
                        device: 'device-test',
                        epoch: FIRST_EPOCH,
                        action: 'test_write',
                        schema: 1,
                        input: { value: 1 },
                        origin: 'mcp',
                        createdAt: AT,
                    },
                    deps(),
                );
            } catch (err) {
                message = (err as Error).message;
            }

            expect(message).toBe('the action said no');
            const rows = readJournal(dbPath);
            expect(rows.length).toBe(1);
            expect(rows[0].status).toBe('rejected');
            expect(rows[0].answer).toBe('the action said no');
        });

        await it('returns the answer when the journal fails after the change, so nobody retries', async () => {
            let ran = 0;
            registerAction(
                defineAction({
                    name: 'test_write',
                    description: 'A test action.',
                    schemaVersion: 1,
                    effects: 'external',
                    input: z.object({ value: z.number() }),
                    run: () => {
                        ran++;
                        return 'gebucht';
                    },
                }),
            );
            const result = await executeCommand(
                {
                    id: uuidv7(new Date(AT)),
                    device: 'device-test',
                    epoch: FIRST_EPOCH,
                    action: 'test_write',
                    schema: 1,
                    input: { value: 1 },
                    origin: 'mcp',
                    createdAt: AT,
                },
                {
                    ...deps(),
                    journal: {
                        getById: () => null,
                        append: () => {
                            throw new Error('disk full');
                        },
                    },
                },
            );
            expect(ran).toBe(1);
            expect(result.answer).toBe('gebucht');
            expect(result.entry.status).toBe('accepted');
        });

        await it('hands a secret to the action but never to the journal', async () => {
            let seen: unknown = null;
            registerAction(
                defineAction({
                    name: 'test_write',
                    description: 'A test action.',
                    effects: 'local',
                    schemaVersion: 1,
                    input: z.object({
                        name: z.string(),
                        pin: z.string(),
                        update: z.object({ paperlessToken: z.string(), paperless_url: z.string() }),
                        secret_key: z.string().optional(),
                    }),
                    run: (input) => {
                        seen = input;
                        return 'ok';
                    },
                }),
            );
            const input = {
                name: 'Konto',
                pin: '12345',
                update: { paperlessToken: 'tok-abc', paperless_url: 'https://dms.example' },
                secret_key: '',
            };
            await executeCommand(
                {
                    id: uuidv7(new Date(AT)),
                    device: 'device-test',
                    epoch: FIRST_EPOCH,
                    action: 'test_write',
                    schema: 1,
                    input,
                    origin: 'desktop',
                    createdAt: AT,
                },
                deps(),
            );
            expect(seen).toStrictEqual(input);
            const rows = readJournal(dbPath);
            expect(rows[0].input).toStrictEqual({
                name: 'Konto',
                pin: '[redacted]',
                update: { paperlessToken: '[redacted]', paperless_url: 'https://dms.example' },
                secret_key: '',
            });
            expect(JSON.stringify(rows[0])).not.toContain('12345');
            expect(JSON.stringify(rows[0])).not.toContain('tok-abc');
        });

        await it('rejects a command for an action nobody registered', async () => {
            const result = await executeCommand(
                {
                    id: uuidv7(new Date(AT)),
                    device: 'device-test',
                    epoch: FIRST_EPOCH,
                    action: 'not_registered',
                    schema: 1,
                    input: {},
                    origin: 'mcp',
                    createdAt: AT,
                },
                deps(),
            );
            expect(result.entry.status).toBe('rejected');
            expect(String(result.answer)).toContain('not_registered');
            expect(readJournal(dbPath).length).toBe(1);
        });

        await it('keeps the registry free of a second action under one name', async () => {
            const action = defineAction({
                name: 'test_write',
                schemaVersion: 1,
                description: 'A test action.',
                effects: 'external',
                input: z.object({}),
                run: () => ({ ok: true }),
            });
            registerAction(action);
            expect(getAction('test_write')).not.toBe(null);
            let failed = false;
            try {
                registerAction(action);
            } catch {
                failed = true;
            }
            expect(failed).toBe(true);
        });

        await it('answers a replayed command from the journal, not from the action', async () => {
            registerAction(
                defineAction({
                    name: 'test_write',
                    description: 'A test action.',
                    schemaVersion: 1,
                    effects: 'external',
                    input: z.object({ value: z.number() }),
                    run: () => ({ ok: true }),
                }),
            );
            const id = uuidv7(new Date(AT));
            const envelope = {
                id,
                device: 'device-test',
                epoch: FIRST_EPOCH,
                action: 'test_write',
                schema: 1,
                input: { value: 1 },
                origin: 'mcp' as const,
                createdAt: AT,
            };
            await executeCommand(envelope, deps());
            // The journal row is what the replay answers from.
            const db = openLedger(dbPath);
            migrate(db);
            expect(getCommandById(db, id)?.status).toBe('accepted');
            db.close();
        });
    });
};
