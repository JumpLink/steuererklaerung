/**
 * How much the assistant's tools weigh when a chat begins. Everything here goes to the model again with every
 * message, so it costs money and takes room; see `start-tools.ts`. Asked of the real server, over MCP.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';

import { writeManifestFixture } from '../../helpers/manifest-fixture.ts';
import { allStartTools } from '../../../src/core/actions/assistant/start-tools.ts';
import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import { DEFAULT_SYNC_CONFIG } from '../../../src/core/config/schema/paperless.ts';
import type { AppContext } from '../../../src/core/context.ts';
import { createMcpServerWithTools } from '../../../src/frontends/mcp/server.ts';

/** The most the tools may weigh at the start of a chat, whatever is set up. Raise it only with a reason. */
const LIMIT_KB = 42;

const household = { id: 'home', name: 'Muster', kind: 'privat', accounts: ['fints:*'] };
const business = { id: 'shop', name: 'Muster GbR', kind: 'gbr', accounts: ['camt:*'] };
const everything = {
    ...business,
    accounts: ['qonto:*', 'camt:*'],
    dms: { type: 'paperless', paperless: { url: 'https://paperless.example', token: 'none' } },
};

/** What an agent makes of a tool for its model: the prefixed name, the description and the input. */
const bytes = (tools: readonly { name: string; description?: string; inputSchema: unknown }[]): number =>
    tools.reduce(
        (sum, { name, description, inputSchema }) =>
            sum +
            new TextEncoder().encode(
                JSON.stringify({ name: `steuererklaerung_${name}`, description, input_schema: inputSchema }),
            ).length,
        0,
    );

export default async () => {
    await describe('the assistant’s tools when a chat begins', async () => {
        let dir = '';
        const close: (() => Promise<void>)[] = [];

        /** A chat with the app's server. `listens`: the agent asks for the list again when it is told to. */
        const chat = async (entities: Record<string, unknown>[], { listens = true, name = 'agent' } = {}) => {
            vi.stubEnv('STEUER_WORKSPACE', writeManifestFixture({ entities } as never).path);
            const server = createMcpServerWithTools({ config: DEFAULT_SYNC_CONFIG } as unknown as AppContext);
            const client = new Client({ name, version: '1' });
            const [ours, theirs] = InMemoryTransport.createLinkedPair();
            await Promise.all([server.connect(ours), client.connect(theirs)]);
            if (listens)
                client.setNotificationHandler(ToolListChangedNotificationSchema, async () => {
                    await client.listTools();
                });
            close.push(() => client.close());
            const list = async () => (await client.listTools()).tools;
            const call = async (tool: string, args: Record<string, unknown>) =>
                ((await client.callTool({ name: tool, arguments: args })).content as { text: string }[])[0]?.text ?? '';
            return { list, call };
        };

        beforeEach(async () => {
            dir = mkdtempSync(join(tmpdir(), 'steuer-start-'));
            vi.stubEnv('XDG_DATA_HOME', join(dir, 'data'));
            vi.stubEnv('XDG_CONFIG_HOME', join(dir, 'config'));
            vi.stubEnv('STEUER_ASSISTANT', '1');
            vi.stubEnv('STEUER_ASSISTANT_AUTONOMY', 'autonomous');
        });
        afterEach(async () => {
            for (const end of close.splice(0)) await end();
            vi.unstubAllEnvs();
            rmSync(dir, { recursive: true, force: true });
        });

        await it(`weigh at most ${LIMIT_KB} KB, whatever is set up`, async () => {
            for (const entities of [[household], [business], [everything, household]]) {
                const tools = await (await chat(entities)).list();
                const kb = bytes(tools) / 1024;
                console.log(
                    `    ${entities.map(({ kind }) => kind).join(' + ')}: ${tools.length} tools, ${kb.toFixed(1)} KB`,
                );
                expect(kb < LIMIT_KB).toBe(true);
            }
        });

        await it('fit what the person has set up', async () => {
            const names = async (entities: Record<string, unknown>[]) =>
                (await (await chat(entities)).list()).map(({ name }) => name);
            const home = await names([household]);
            expect(home).toContain('est_report');
            for (const tool of [
                'ustva_report',
                'list_receivables',
                'list_qonto_invoices',
                'search_paperless_documents',
            ])
                expect(home).not.toContain(tool);
            const all = await names([everything]);
            for (const tool of [
                'ustva_report',
                'list_receivables',
                'list_qonto_invoices',
                'search_paperless_documents',
            ])
                expect(all).toContain(tool);
            expect(all).not.toContain('est_report');
        });

        await it('are all in the catalog, and no description is longer than providers take', async () => {
            expect(allStartTools().filter((tool) => !CATALOG[tool])).toStrictEqual([]);
            for (const { name, description } of await (await chat([everything, household])).list())
                expect([name, (description ?? '').length <= 1024]).toStrictEqual([name, true]);
        });

        await it('lose nothing: every other tool is named by its area and can be switched on', async () => {
            vi.stubEnv('STEUER_ASSISTANT', undefined);
            const whole = (await (await chat([everything, household])).list()).map(({ name }) => name);
            vi.stubEnv('STEUER_ASSISTANT', '1');
            const { list, call } = await chat([everything, household]);
            const start = await list();
            const opener = start.find(({ name }) => name === 'open_tools');
            const inputs = (opener?.inputSchema.properties ?? {}) as { area?: { enum: string[] } };
            const areas = inputs.area?.enum ?? [];
            expect(areas.length > 1).toBe(true);
            const named = (await Promise.all(areas.map((area) => call('open_tools', { area })))).join('\n');
            for (const tool of whole)
                expect([tool, start.some(({ name }) => name === tool) || named.includes(`${tool}: `)]).toStrictEqual([
                    tool,
                    true,
                ]);
        });

        await it('are switched on by name for an agent that takes new tools, and called by that name', async () => {
            const { list, call } = await chat([business]);
            expect((await list()).map(({ name }) => name)).not.toContain('list_backups');
            expect(await call('list_backups', {})).toContain('disabled');
            expect(await call('open_tools', { names: ['list_backups', 'submit_filing'] })).toContain(
                'Switched on: list_backups',
            );
            expect((await list()).map(({ name }) => name)).toContain('list_backups');
            expect((await list()).map(({ name }) => name)).not.toContain('submit_filing');
            expect(await call('list_backups', {})).not.toContain('disabled');
        });

        await it('are there from the start of the next chat for an agent that does not', async () => {
            const deaf = await chat([business], { listens: false, name: 'deaf' });
            await deaf.list();
            expect(await deaf.call('open_tools', { names: ['list_backups'] })).toContain('start a new chat');
            const next = await chat([business], { listens: false, name: 'deaf' });
            expect((await next.list()).map(({ name }) => name)).toContain('list_backups');
            expect((await (await chat([business], { name: 'other' })).list()).map(({ name }) => name)).not.toContain(
                'list_backups',
            );
        });

        await it('stay out of reach where they are not offered at all', async () => {
            vi.stubEnv('STEUER_ASSISTANT_AUTONOMY', 'read-only');
            const { call } = await chat([business]);
            expect(await call('open_tools', { names: ['delete_receipt'] })).toContain('no such tool: delete_receipt');
        });
    });
};
