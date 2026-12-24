/**
 * The core write catalog and `runAction` (ADR 0006 step 1d).
 *
 * The catalog is the frontend-independent half of the command layer: a named, versioned write per
 * core action, so the desktop (and later the CLI and the web) write through the SAME names. These
 * tests cover the three things that make it trustworthy:
 *
 *   - every entry is NAMED, VERSIONED, has a zod input and declares its `effects`;
 *   - `runAction` journals exactly one row, with the right origin, action and input;
 *   - a `local` action's write and its journal row commit TOGETHER — a change never travels alone.
 *
 * A temp ledger and a temp manifest throughout — nothing writes real data.
 */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { globalRegistry } from 'zod/v4/core';

import { listCommands, migrate, openLedger } from '@steuererklaerung/store';

import {
    CATALOG,
    CATALOG_EFFECTS,
    listCatalogActions,
    registerCatalog,
} from '../../../src/core/commands/catalog/index.ts';
import { runAction } from '../../../src/core/commands/catalog/run.ts';
import { clearActions, defineAction, getAction, registerAction } from '../../../src/core/commands/registry.ts';
import { resetDeviceIdCache } from '../../../src/core/commands/device.ts';
import { withLedger } from '../../../src/core/actions/ledger-scope.ts';
import { recordFiling } from '../../../src/core/actions/filings.ts';

const AT = '2026-12-10T10:00:00.000Z';

/** The journal's rows, read straight from the ledger. */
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
    await describe('core write catalog', async () => {
        let dir = '';
        let dbPath = '';

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'command-catalog-'));
            dbPath = join(dir, 'ledger.db');
            resetDeviceIdCache();
            clearActions();
        });
        afterEach(() => {
            rmSync(dir, { recursive: true, force: true });
            clearActions();
        });

        // ── The catalog's shape ─────────────────────────────────────────────────────────────────

        await it('has an entry for every core write', async () => {
            const names = listCatalogActions().map((a) => a.name);
            expect(names.length).toBeGreaterThan(0);
            // The desktop's write call sites: each of these has a button behind it.
            for (const expected of [
                'update_entity',
                'remove_entity',
                'assign_account',
                'upsert_kind',
                'remove_kind',
                'remember_rule',
                'save_document_rules',
                'record_filing',
                'confirm_beleg_decision',
                'link_document_to_transaction',
                'apply_proposal',
                'store_receipt',
                'save_outgoing_invoice_draft',
                'classify_documents',
                'create_filing_snapshot',
                'sign_off_filing',
                'submit_filing',
            ]) {
                expect(names.includes(expected)).toBe(true);
            }
        });

        await it('names every action canonically, in snake_case', async () => {
            for (const action of listCatalogActions()) {
                expect(action.name).toMatch(/^[a-z][a-z0-9_]*$/);
                // Canonical means derived from the core function: `updateEntity` → `update_entity`.
                expect(action.name).toBe(action.name.toLowerCase());
                expect(action.name.includes('-')).toBe(false);
            }
        });

        await it('has a unique name per action', async () => {
            const names = listCatalogActions().map((a) => a.name);
            expect(new Set(names).size).toBe(names.length);
            // The map is keyed by the name too, so a duplicate could not hide.
            expect(Object.keys(CATALOG).sort()).toStrictEqual([...names].sort());
        });

        await it('names the entity `entityId` in every input — the tax guard and the agents rely on it', async () => {
            const named = listCatalogActions().filter(
                (a) => 'entity' in ((a.input as unknown as { shape?: Record<string, unknown> }).shape ?? {}),
            );
            expect(named.map((a) => a.name)).toStrictEqual([]);
        });

        await it('gives every action a schema version, a zod input and an effect', async () => {
            for (const action of listCatalogActions()) {
                expect(Number.isInteger(action.schemaVersion) && action.schemaVersion > 0).toBe(true);
                expect(action.input).toBeDefined();
                // A zod object — `safeParse` is what the command layer calls.
                expect(typeof action.input.safeParse).toBe('function');
                // `read` is the third effect (ADR 0006 step 2b): the action changes nothing, so it
                // is not a command — no id, no journal row, no serialization.
                expect(['local', 'external', 'read']).toContain(action.effects);
            }
        });

        await it('describes every action for an agent that will call it', async () => {
            // The catalog is the ONE source for every frontend, and the MCP server will expose
            // every entry as a tool. So every entry says what it changes, what it returns and
            // what it does to the world — in English, in the style of the MCP tool descriptions.
            for (const action of listCatalogActions()) {
                expect(typeof action.description).toBe('string');
                expect(action.description.trim().length).toBeGreaterThan(20);
                // An agent reads the description; a description with no sentence in it is no help.
                expect(action.description).toMatch(/[.!?]\s*$/);
            }
        });

        await it('describes every input field, so a caller knows what to send', async () => {
            const offenders: string[] = [];
            for (const action of listCatalogActions()) {
                const shape = (action.input as unknown as { shape?: Record<string, unknown> }).shape;
                expect(shape).toBeDefined();
                for (const [field, schema] of Object.entries(shape ?? {})) {
                    // zod v4 keeps the description in the global registry, not on the schema.
                    const described = globalRegistry.get(schema as never)?.description;
                    if (typeof described !== 'string' || described.trim().length === 0) {
                        offenders.push(`${action.name}.${field}`);
                    }
                    // The field name must survive the trip: camelCase in, camelCase out.
                    if (!/^[a-z][A-Za-z0-9]*$/.test(field)) offenders.push(`${action.name}.${field} (name)`);
                }
            }
            expect(offenders).toStrictEqual([]);
        });

        await it('classifies every action in the effects table', async () => {
            for (const action of listCatalogActions()) {
                expect(CATALOG_EFFECTS[action.name]).toBe(action.effects);
            }
            expect(Object.keys(CATALOG_EFFECTS).sort()).toStrictEqual(
                listCatalogActions()
                    .map((a) => a.name)
                    .sort(),
            );
        });

        await it('registers the catalog into the registry', async () => {
            registerCatalog();
            for (const action of listCatalogActions()) {
                expect(getAction(action.name)?.name).toBe(action.name);
            }
        });

        await it('rejects an input that does not fit the schema', async () => {
            const action = CATALOG['record_filing'];
            // `period` is required — a filing without one is not a filing.
            const parsed = action.input.safeParse({ entityId: 'e1', kind: 'ustva' });
            expect(parsed.success).toBe(false);
        });

        // ── runAction ──────────────────────────────────────────────────────────────────────────

        await it('journals one row with the origin, the action and the input', async () => {
            registerCatalog();
            const input = {
                entityId: 'e1',
                kind: 'ustva',
                period: '2025-Q1',
                amount: 100,
                note: 'test',
            };
            const answer = await runAction('record_filing', input, {
                origin: 'desktop',
                dbPath,
                device: 'device-test',
                now: () => new Date(AT),
            });

            const rows = readJournal(dbPath);
            expect(rows.length).toBe(1);
            expect(rows[0].action).toBe('record_filing');
            expect(rows[0].origin).toBe('desktop');
            expect(rows[0].status).toBe('accepted');
            expect(rows[0].input).toStrictEqual(input);
            // The answer is the action's own — the filing that was written.
            expect(answer).toBeDefined();
        });

        await it("writes the local action's change and its journal row together", async () => {
            registerCatalog();
            const input = {
                entityId: 'e1',
                kind: 'ustva',
                period: '2025-Q1',
                amount: 100,
                note: 'test',
            };
            await runAction('record_filing', input, {
                origin: 'desktop',
                dbPath,
                device: 'device-test',
                now: () => new Date(AT),
            });

            // Both are there: the filing in the register and the row in the journal.
            const db = openLedger(dbPath);
            try {
                migrate(db);
                const filings = db.prepare('SELECT entity_id, kind, period FROM filings').all();
                expect(filings.length).toBe(1);
            } finally {
                db.close();
            }
            expect(readJournal(dbPath).length).toBe(1);
        });

        await it('rethrows a thrown action and journals it as rejected', async () => {
            registerCatalog();
            // A pattern of only spaces passes the schema (it is not empty) but the ACTION refuses
            // it — so this is a throw, not a rejection, and the caller must see the error.
            let thrown: unknown = null;
            try {
                await runAction(
                    'remember_rule',
                    { entityId: 'e1', pattern: '   ', category: 'x' },
                    { origin: 'desktop', dbPath, device: 'device-test', now: () => new Date(AT) },
                );
            } catch (err) {
                thrown = err;
            }
            expect(thrown).toBeInstanceOf(Error);

            const rows = readJournal(dbPath);
            expect(rows.length).toBe(1);
            expect(rows[0].status).toBe('rejected');
            expect(rows[0].action).toBe('remember_rule');
        });

        await it('refuses an unknown action by name', async () => {
            let thrown: unknown = null;
            try {
                await runAction('no_such_action', {}, { origin: 'desktop', dbPath });
            } catch (err) {
                thrown = err;
            }
            expect(thrown).toBeInstanceOf(Error);
            expect(String((thrown as Error).message)).toContain('no_such_action');
        });

        await it('refuses an input that does not fit, and journals the refusal', async () => {
            registerCatalog();
            await expect(
                runAction(
                    'record_filing',
                    { entityId: 'e1', kind: 'ustva' },
                    { origin: 'desktop', dbPath, device: 'device-test', now: () => new Date(AT) },
                ),
            ).rejects.toThrow(/does not fit the schema of record_filing/);
            const rows = readJournal(dbPath);
            expect(rows.length).toBe(1);
            expect(rows[0].status).toBe('rejected');
        });

        await it("rolls a local action's change back when it throws", async () => {
            // A local action that WRITES and then throws: the write must be gone, and the trail
            // must say "tried and failed". The action writes into the ledger's ambient scope —
            // the same scope the command opened — so the rollback is the transaction's own.
            registerAction(
                defineAction({
                    name: 'test_write_then_throw',
                    description: 'A test action.',
                    schemaVersion: 1,
                    effects: 'local',
                    input: z.object({ value: z.number() }),
                    run: (input: { value: number }) => {
                        withLedger((db) => {
                            db.prepare('INSERT INTO entities (id, name, note) VALUES (?, ?, ?)').run(
                                'written-then-lost',
                                `value ${input.value}`,
                                null,
                            );
                        });
                        throw new Error('the action said no');
                    },
                }),
            );

            let thrown: unknown = null;
            try {
                await runAction(
                    'test_write_then_throw',
                    { value: 1 },
                    {
                        origin: 'desktop',
                        dbPath,
                        device: 'device-test',
                        now: () => new Date(AT),
                    },
                );
            } catch (err) {
                thrown = err;
            }
            expect(thrown).toBeInstanceOf(Error);
            expect((thrown as Error).message).toBe('the action said no');

            // The change is gone …
            const db = openLedger(dbPath);
            try {
                migrate(db);
                const rows = db.prepare('SELECT COUNT(*) AS n FROM entities').get() as { n: number };
                expect(rows.n).toBe(0);
            } finally {
                db.close();
            }
            // … and the trail says the command was tried and failed.
            const journalRows = readJournal(dbPath);
            expect(journalRows.length).toBe(1);
            expect(journalRows[0].status).toBe('rejected');
        });

        await it('keeps the change of a local action and its journal row together', async () => {
            // The other half of the same claim: an action that does NOT throw leaves BOTH the
            // write and the row behind — one transaction, so a crash cannot split them.
            registerAction(
                defineAction({
                    name: 'test_write_and_keep',
                    description: 'A test action.',
                    schemaVersion: 1,
                    effects: 'local',
                    input: z.object({ value: z.number() }),
                    run: (input: { value: number }) => {
                        withLedger((db) => {
                            db.prepare('INSERT INTO entities (id, name, note) VALUES (?, ?, ?)').run(
                                'written-and-kept',
                                `value ${input.value}`,
                                null,
                            );
                        });
                        return { written: input.value };
                    },
                }),
            );

            await runAction(
                'test_write_and_keep',
                { value: 2 },
                {
                    origin: 'desktop',
                    dbPath,
                    device: 'device-test',
                    now: () => new Date(AT),
                },
            );

            const db = openLedger(dbPath);
            try {
                migrate(db);
                const rows = db.prepare('SELECT COUNT(*) AS n FROM entities').get() as { n: number };
                expect(rows.n).toBe(1);
            } finally {
                db.close();
            }
            expect(readJournal(dbPath).length).toBe(1);
        });

        await it('runs the same action twice under two command ids', async () => {
            registerCatalog();
            const input = { entityId: 'e1', kind: 'ustva', period: '2025-Q1', amount: 100 };
            await runAction('record_filing', input, {
                origin: 'desktop',
                dbPath,
                device: 'device-test',
                now: () => new Date(AT),
            });
            await runAction('record_filing', input, {
                origin: 'desktop',
                dbPath,
                device: 'device-test',
                now: () => new Date(AT),
            });
            // Two commands, two rows — a replay is the CALLER's job (the same id), not the layer's.
            expect(readJournal(dbPath).length).toBe(2);
        });

        // ── The core action still works the way it did ──────────────────────────────────────────

        await it('writes the same filing the core action writes', async () => {
            const input = { entityId: 'e1', kind: 'ustva', period: '2025-Q1', amount: 100 };
            await runAction('record_filing', input, {
                origin: 'desktop',
                dbPath,
                device: 'device-test',
                now: () => new Date(AT),
            });
            // The row the command wrote is a row in the ledger, of the same shape the core
            // action writes — the catalog wraps the action, it does not re-implement it.
            const db = openLedger(dbPath);
            try {
                migrate(db);
                const found = db.prepare('SELECT entity_id, period, amount FROM filings WHERE entity_id = ?').all('e1');
                expect(found.length).toBe(1);
            } finally {
                db.close();
            }
        });

        await it('still records a filing through the core action itself', async () => {
            // The core action is unchanged — the catalog wraps it, it does not replace it.
            const filing = recordFiling({ entityId: 'e2', kind: 'ustva', period: '2025-Q2', amount: 50 });
            expect(filing.entityId).toBe('e2');
        });
    });
};
