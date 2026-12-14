/**
 * The MCP server's writes as commands (ADR 0006 point 4): a write tool leaves exactly one journal
 * row, a read tool leaves none, and a call that waits for an approval leaves none until it is
 * actually executed. A temp ledger and made-up tools throughout.
 */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { listCommands, openLedger, migrate } from '@steuererklaerung/store';

import { clearActions } from '../../../src/core/commands/registry.ts';
import { resetDeviceIdCache } from '../../../src/core/commands/device.ts';
import { routeWritesThroughCommands, commandOrigin } from '../../../src/frontends/mcp/command-layer.ts';
import { routeWritesThroughApprovals } from '../../../src/frontends/mcp/approvals.ts';
import { registerCatalogToolTiersForAllGroups } from '../../../src/frontends/mcp/catalog-registry.ts';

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
    await describe('MCP command layer', async () => {
        let dir = '';
        let dbPath = '';

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'mcp-command-layer-'));
            dbPath = join(dir, 'ledger.db');
            resetDeviceIdCache();
            clearActions();
        });
        afterEach(() => {
            rmSync(dir, { recursive: true, force: true });
            clearActions();
        });

        const journal = () => {
            const db = openLedger(dbPath);
            try {
                migrate(db);
                return listCommands(db, { limit: 100 });
            } finally {
                db.close();
            }
        };

        /** A server with the command layer and one write tool and one read tool. */
        function setup(opts: { origin?: 'mcp' | 'assistant' } = {}) {
            const { server, handlers } = stubServer();
            routeWritesThroughCommands(server, { dbPath, device: 'device-test', origin: opts.origin ?? 'mcp' });
            server.registerTool(
                'beispiel_schreiben',
                {
                    annotations: { readOnlyHint: false },
                    inputSchema: { wert: z.number() },
                } as never,
                (async (params: { wert: number }) => ({
                    content: [{ type: 'text', text: String(params.wert) }],
                })) as never,
            );
            server.registerTool(
                'beispiel_lesen',
                { annotations: { readOnlyHint: true }, inputSchema: {} } as never,
                (async () => ({ content: [{ type: 'text', text: 'gelesen' }] })) as never,
            );
            return handlers;
        }

        await it('journals a write tool call exactly once', async () => {
            const handlers = setup();
            const result = (await handlers.beispiel_schreiben({ wert: 5 })) as { content: { text: string }[] };
            // The caller sees the tool's own result.
            expect(result.content[0].text).toBe('5');

            const rows = journal();
            expect(rows.length).toBe(1);
            expect(rows[0].action).toBe('beispiel_schreiben');
            expect(rows[0].status).toBe('accepted');
            expect(rows[0].origin).toBe('mcp');
            expect(rows[0].schema).toBe(1);
            expect(rows[0].input).toStrictEqual({ wert: 5 });
        });

        await it('journals nothing for a read tool', async () => {
            const handlers = setup();
            await handlers.beispiel_lesen({});
            expect(journal().length).toBe(0);
        });

        await it('journals the assistant origin for the app’s own assistant pane', async () => {
            const handlers = setup({ origin: 'assistant' });
            await handlers.beispiel_schreiben({ wert: 1 });
            expect(journal()[0].origin).toBe('assistant');
        });

        await it('reads the origin from the assistant marker', async () => {
            expect(commandOrigin({ STEUER_ASSISTANT: '1' })).toBe('assistant');
            expect(commandOrigin({ STEUER_ASSISTANT: '0' })).toBe('mcp');
            expect(commandOrigin({})).toBe('mcp');
        });

        await it('journals a call with a bad input as rejected, without running the tool', async () => {
            const { server, handlers } = stubServer();
            let ran = 0;
            routeWritesThroughCommands(server, { dbPath, device: 'device-test', origin: 'mcp' });
            server.registerTool(
                'beispiel_schreiben',
                { annotations: { readOnlyHint: false }, inputSchema: { wert: z.number() } } as never,
                (async () => {
                    ran++;
                    return { content: [{ type: 'text', text: 'ok' }] };
                }) as never,
            );

            await handlers.beispiel_schreiben({ wert: 'keine Zahl' });
            expect(ran).toBe(0);
            const rows = journal();
            expect(rows.length).toBe(1);
            expect(rows[0].status).toBe('rejected');
        });

        await it('journals a tool that answers isError as rejected and hands the answer back', async () => {
            const { server, handlers } = stubServer();
            routeWritesThroughCommands(server, { dbPath, device: 'device-test', origin: 'mcp' });
            server.registerTool(
                'beispiel_schreiben',
                { annotations: { readOnlyHint: false }, inputSchema: { wert: z.number() } } as never,
                (async () => ({
                    isError: true,
                    content: [{ type: 'text', text: 'Zeitraum festgeschrieben' }],
                })) as never,
            );

            const result = (await handlers.beispiel_schreiben({ wert: 1 })) as { isError: boolean };
            expect(result.isError).toBe(true);
            const rows = journal();
            expect(rows.length).toBe(1);
            expect(rows[0].status).toBe('rejected');
        });

        await it('runs each server’s own handler when several servers register one tool', async () => {
            const calls: string[] = [];
            const make = (label: string) => {
                const { server, handlers } = stubServer();
                routeWritesThroughCommands(server, { dbPath, device: 'device-test', origin: 'mcp' });
                server.registerTool(
                    'beispiel_schreiben',
                    { annotations: { readOnlyHint: false }, inputSchema: { wert: z.number() } } as never,
                    (async () => {
                        calls.push(label);
                        return { content: [{ type: 'text', text: label }] };
                    }) as never,
                );
                return handlers;
            };
            const first = make('erste');
            const second = make('zweite');
            await second.beispiel_schreiben({ wert: 1 });
            await first.beispiel_schreiben({ wert: 1 });
            expect(calls).toStrictEqual(['zweite', 'erste']);
        });

        await it('journals nothing while a call waits for an approval, and one row once it runs', async () => {
            const { server, handlers } = stubServer();
            // The approval router is installed BEFORE the command layer, exactly as in server.ts:
            // the first wrapper installed runs first, so a queued call returns in the router and
            // never reaches the command layer.
            const router = routeWritesThroughApprovals(server, { session: 'ses', autonomy: 'confirm-writes' });
            routeWritesThroughCommands(server, { dbPath, device: 'device-test', origin: 'assistant' });

            // A tool name from the approval tier — the router only queues a tool it knows. The tier of
            // an action is a field of the action, handed to the core by the registration.
            registerCatalogToolTiersForAllGroups();
            const TOOL = 'lock_period';
            let ran = 0;
            server.registerTool(
                TOOL,
                { annotations: { readOnlyHint: false }, inputSchema: { wert: z.number() } } as never,
                (async () => {
                    ran++;
                    return { content: [{ type: 'text', text: 'ok' }] };
                }) as never,
            );

            // The call is QUEUED: the tool did not run and nothing was journalled.
            const queued = (await handlers[TOOL]({ wert: 3 })) as { content: { text: string }[] };
            expect(JSON.parse(queued.content[0].text).status).toBe('approval_pending');
            expect(ran).toBe(0);
            expect(journal().length).toBe(0);

            // The approved call runs through the router's own handle — and through the command layer.
            await router.invoke(TOOL, { wert: 3 });
            expect(ran).toBe(1);
            const rows = journal();
            expect(rows.length).toBe(1);
            expect(rows[0].action).toBe(TOOL);
            expect(rows[0].origin).toBe('assistant');
        });
    });
};
