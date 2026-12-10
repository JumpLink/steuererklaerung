/**
 * The MCP layer's `expected_row_hash` (ADR 0006 point 7, step 1c).
 *
 * The claim under test is not "the tool failed" — a tool fails in many ways. The claim is that a
 * write with a STALE hash writes NOTHING and answers with an error that carries the current hash
 * and the current row — and that a write WITHOUT the field behaves exactly as before.
 *
 * A temp ledger and a real contact row throughout.
 */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import {
    listCommands,
    listContacts,
    migrate,
    openLedger,
    rowHash,
    upsertContact,
    type LedgerDatabase,
} from '@steuererklaerung/store';

import { clearActions } from '../../../src/core/commands/registry.ts';
import { resetDeviceIdCache } from '../../../src/core/commands/device.ts';
import { withLedger } from '../../../src/core/actions/ledger-scope.ts';
import { routeWritesThroughCommands } from '../../../src/frontends/mcp/command-layer.ts';
import {
    TOOL_PRECONDITION_TABLES,
    preconditionKey,
    preconditionsOf,
} from '../../../src/frontends/mcp/preconditions.ts';

const AT = '2026-12-10T10:00:00.000Z';

type Handler = (...a: unknown[]) => unknown;

function stubServer() {
    const handlers: Record<string, Handler> = {};
    const server = {
        registerTool: (name: string, _config: unknown, cb: Handler) => {
            handlers[name] = cb;
            return undefined;
        },
    } as unknown as McpServer;
    return { server, handlers };
}

export default async () => {
    await describe('MCP preconditions', async () => {
        let dir = '';
        let dbPath = '';

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'mcp-pre-'));
            dbPath = join(dir, 'ledger.db');
            resetDeviceIdCache();
            clearActions();
        });
        afterEach(() => {
            rmSync(dir, { recursive: true, force: true });
            clearActions();
        });

        function open(): LedgerDatabase {
            const db = openLedger(dbPath);
            migrate(db);
            return db;
        }

        function journal() {
            const db = open();
            try {
                return listCommands(db, { limit: 100 });
            } finally {
                db.close();
            }
        }

        /** The contact's name as it is stored now. */
        function contactName(id = 'c1'): string | null {
            const db = open();
            try {
                const row = db.prepare('SELECT name FROM contacts WHERE id = ?').get(id) as
                    | { name: string | null }
                    | undefined;
                return row?.name ?? null;
            } finally {
                db.close();
            }
        }

        function seedContact(name = 'Muster GmbH'): void {
            const db = open();
            try {
                upsertContact(db, { id: 'c1', entityId: 'gbr', kind: 'company', name }, AT);
            } finally {
                db.close();
            }
        }

        /** The server with the command layer and a `save_contact` tool that writes the name. */
        function setup() {
            const { server, handlers } = stubServer();
            routeWritesThroughCommands(server, { dbPath, device: 'device-test', origin: 'mcp' });
            let saw: Record<string, unknown> | null = null;
            server.registerTool(
                'save_contact',
                {
                    annotations: { readOnlyHint: false },
                    inputSchema: { id: z.string(), name: z.string() },
                } as never,
                (async (params: { id: string; name: string }) => {
                    saw = params;
                    // The real tools write through the ledger SCOPE: inside the command's
                    // transaction, on the command's own db — never on a second connection.
                    withLedger((db) => {
                        upsertContact(db, { id: params.id, entityId: 'gbr', kind: 'company', name: params.name }, AT);
                    });
                    return { content: [{ type: 'text', text: `gespeichert: ${params.name}` }] };
                }) as never,
            );
            return { handlers, seen: () => saw };
        }

        await it('refuses a write with a stale hash and writes nothing', async () => {
            seedContact();
            const { handlers } = setup();

            const result = (await handlers.save_contact({
                id: 'c1',
                name: 'Neuer Name',
                expected_row_hash: 'ein-veralteter-hash',
            })) as { isError?: boolean; content: { text: string }[] };

            expect(result.isError).toBe(true);
            expect(contactName()).toBe('Muster GmbH');
        });

        await it('answers the conflict with the current hash and the current row', async () => {
            seedContact();
            const { handlers } = setup();
            const db = open();
            let current: string | null;
            try {
                current = rowHash(db, 'contacts', 'c1');
            } finally {
                db.close();
            }

            const result = (await handlers.save_contact({
                id: 'c1',
                name: 'Neuer Name',
                expected_row_hash: 'ein-veralteter-hash',
            })) as { isError?: boolean; content: { text: string }[] };

            const text = result.content[0].text;
            expect(text).toMatch(/changed/);
            expect(text).toContain(current as string);
            expect(text).toContain('Muster GmbH');
        });

        await it('journals the refused write as a conflict', async () => {
            seedContact();
            const { handlers } = setup();

            await handlers.save_contact({
                id: 'c1',
                name: 'Neuer Name',
                expected_row_hash: 'ein-veralteter-hash',
            });

            const rows = journal();
            expect(rows.length).toBe(1);
            expect(rows[0].status).toBe('conflict');
            expect(rows[0].action).toBe('save_contact');
        });

        await it('writes as before when the field is omitted', async () => {
            seedContact();
            const { handlers } = setup();

            const result = (await handlers.save_contact({ id: 'c1', name: 'Neuer Name' })) as {
                isError?: boolean;
                content: { text: string }[];
            };

            expect(result.isError).toBeUndefined();
            expect(contactName()).toBe('Neuer Name');
            expect(journal()[0].status).toBe('accepted');
        });

        await it('writes when the hash is the current one', async () => {
            seedContact();
            const { handlers } = setup();
            const db = open();
            let current: string | null;
            try {
                current = rowHash(db, 'contacts', 'c1');
            } finally {
                db.close();
            }

            const result = (await handlers.save_contact({
                id: 'c1',
                name: 'Neuer Name',
                expected_row_hash: current,
            })) as { isError?: boolean };

            expect(result.isError).toBeUndefined();
            expect(contactName()).toBe('Neuer Name');
            expect(journal()[0].status).toBe('accepted');
        });

        await it('never lets the handler see the precondition field', async () => {
            seedContact();
            const { handlers, seen } = setup();
            const db = open();
            let current: string | null;
            try {
                current = rowHash(db, 'contacts', 'c1');
            } finally {
                db.close();
            }

            await handlers.save_contact({
                id: 'c1',
                name: 'Neuer Name',
                expected_row_hash: current,
            });

            expect(seen()).toStrictEqual({ id: 'c1', name: 'Neuer Name' });
        });

        await it('refuses a write that expects a row to not exist when the row exists', async () => {
            seedContact();
            const { handlers } = setup();

            const result = (await handlers.save_contact({
                id: 'c1',
                name: 'Neuer Name',
                expected_row_hash: null,
            })) as { isError?: boolean };

            expect(result.isError).toBe(true);
            expect(contactName()).toBe('Muster GmbH');
        });

        await it('gives every listed contact the hash of its row', async () => {
            seedContact();
            const db = open();
            try {
                const contact = listContacts(db, 'gbr')[0];
                expect(contact.rowHash).toBe(rowHash(db, 'contacts', contact.id));
            } finally {
                db.close();
            }
        });

        await it('names the row of a filing by the columns its key has', () => {
            // The filing tools say `entity`, the store says `entity_id`. A precondition that
            // looked for `entity_id` in the input would name NO row at all — and a precondition
            // that names no row guards nothing.
            expect(preconditionKey('record_filing', { entity: 'gbr', kind: 'ustva', period: '2026-Q2' })).toStrictEqual(
                { entity_id: 'gbr', kind: 'ustva', period: '2026-Q2' },
            );
            expect(preconditionKey('remove_filing', { entity: 'gbr', kind: 'ustva', period: '2026-Q2' })).toStrictEqual(
                { entity_id: 'gbr', kind: 'ustva', period: '2026-Q2' },
            );
        });

        await it('names the row of a contact and a contract by its id', () => {
            expect(preconditionKey('save_contact', { id: 'c1' })).toStrictEqual({ id: 'c1' });
            expect(preconditionKey('contracts_save', { id: 'ct1' })).toStrictEqual({ id: 'ct1' });
            expect(preconditionKey('contracts_archive', { id: 'ct1' })).toStrictEqual({ id: 'ct1' });
            expect(preconditionKey('remove_contact', { id: 'c1' })).toStrictEqual({ id: 'c1' });
        });

        await it('names no row when the input does not carry the whole key', () => {
            expect(preconditionKey('record_filing', { entity: 'gbr', kind: 'ustva' })).toBeNull();
            expect(preconditionKey('save_contact', {})).toBeNull();
        });

        await it('guards exactly the six write tools', () => {
            expect(Object.keys(TOOL_PRECONDITION_TABLES).sort()).toStrictEqual([
                'contracts_archive',
                'contracts_save',
                'record_filing',
                'remove_contact',
                'remove_filing',
                'save_contact',
            ]);
        });

        await it('makes a precondition of a filing out of its own input fields', () => {
            expect(
                preconditionsOf('record_filing', {
                    entity: 'gbr',
                    kind: 'ustva',
                    period: '2026-Q2',
                    expected_row_hash: 'ein-hash',
                }),
            ).toStrictEqual([
                { table: 'filings', key: { entity_id: 'gbr', kind: 'ustva', period: '2026-Q2' }, hash: 'ein-hash' },
            ]);
        });
    });
};
