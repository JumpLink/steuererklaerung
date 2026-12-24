/**
 * What the MCP server does not hand to an agent: the actions only the person may run, the ones with a
 * secret in their input, and the tools of a group that is switched off. And the CLI writes no command
 * by hand any more: every action has a generated one.
 *
 * A temp manifest throughout — nothing writes real data.
 */
import { describe, expect, it } from '@gjsify/unit';
import { rmSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { listCatalogActions } from '../../../src/core/commands/catalog/index.ts';
import { agentOmitsSecretsOf, isPersonOnly, secretFieldsOf } from '../../../src/core/commands/catalog/risks.ts';
import { CLI_COMMAND_MODULES } from '../../../src/frontends/cli/main.ts';
import { createMcpServerWithTools, describeMcpTools } from '../../../src/frontends/mcp/server.ts';
import { DEFAULT_SYNC_CONFIG } from '../../../src/core/config/schema/paperless.ts';
import type { AppContext } from '../../../src/core/context.ts';
import { writeManifestFixture } from '../../helpers/manifest-fixture.ts';

export default async () => {
    await describe('withheld actions', async () => {
        await it('writes no CLI command by hand, except the three frontends', async () => {
            const names = CLI_COMMAND_MODULES.map((m) => String(m.command).split(/\s+/)[0]);
            expect(names.sort()).toStrictEqual(['mcp', 'serve', 'web']);
        });

        await it('offers no person-only action as a tool', async () => {
            // A person-only action is the PERSON'S act — the agent may not do it. The generated
            // CLI command still runs it (the CLI is the person); the MCP server does not expose it.
            const registered = describeMcpTools({ config: DEFAULT_SYNC_CONFIG } as unknown as AppContext)
                .flatMap((group) => group.tools)
                .map((tool) => tool.name);
            const wrong = listCatalogActions()
                .map((action) => action.name)
                .filter((name) => isPersonOnly(name))
                .filter((name) => registered.includes(name));
            expect(wrong).toStrictEqual([]);
        });

        await it('offers no action with a secret in its input as a tool', async () => {
            // A secret would travel through the model provider on its way to the agent. The ONE
            // exception is an action that says it omits the secret for an agent: its tool drops
            // the field, so the agent cannot pass one — the action takes it from a store.
            const registered = describeMcpTools({ config: DEFAULT_SYNC_CONFIG } as unknown as AppContext)
                .flatMap((group) => group.tools)
                .map((tool) => tool.name);
            const wrong = listCatalogActions()
                .map((action) => action.name)
                .filter((name) => secretFieldsOf(name).length > 0)
                .filter((name) => !agentOmitsSecretsOf(name))
                .filter((name) => registered.includes(name));
            expect(wrong).toStrictEqual([]);
        });

        await it('takes the generated tools of a switched-off group away, and keeps the rest', async () => {
            // A group that exists only for the generated tools: `projects`. With it off, its
            // catalog actions are gone from the server — and the tools of the other groups are
            // still there, untouched.
            const all = await toolsOfServer({});
            const without = await toolsOfServer({ projects: false });

            const gone = ['list_projects', 'add_time_entry', 'time_report'];
            for (const name of gone) {
                expect(all).toContain(name);
                expect(without).not.toContain(name);
            }
            // Exactly the group's own tools vanish — no more, no less. The group is known from
            // the tool list itself, so the count cannot drift away from the registration.
            const projectsTools = describeMcpTools({} as unknown as AppContext).find((g) => g.group === 'projects');
            expect(projectsTools).toBeDefined();
            const ofGroup = (projectsTools?.tools ?? []).map((tool) => tool.name);
            expect(ofGroup.length).toBeGreaterThan(gone.length);
            for (const name of ofGroup) {
                expect(all).toContain(name);
                expect(without).not.toContain(name);
            }
            // The rest stays: a group switch touches its own group only.
            expect(without.length).toBe(all.length - ofGroup.length);
            expect(without).toContain('save_contact');
            expect(without).toContain('generate_ustva_xml');
        });
    });
};

/**
 * The tools the REAL MCP server exposes, with the given groups switched off.
 *
 * The server reads its groups from the manifest, so the manifest is what carries the switch —
 * the test writes a throwaway one and points the workspace at it. Everything else is the real
 * registration code.
 */
async function toolsOfServer(off: Record<string, boolean>): Promise<string[]> {
    const { dir, path } = writeManifestFixture({
        entities: [{ id: 'x', name: 'X', kind: 'gbr', accounts: ['camt:*'] }],
        app: {
            assistant: { enabled: true },
            mcp: { enabled: true, allowWrite: true, groups: off },
        },
    });
    const previous = process.env.STEUER_WORKSPACE;
    process.env.STEUER_WORKSPACE = path;
    try {
        const server = createMcpServerWithTools({ config: DEFAULT_SYNC_CONFIG } as unknown as AppContext);
        const client = new Client({ name: 'test', version: '0' });
        const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
        await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
        const listed = await client.listTools();
        const names = listed.tools.map((tool) => tool.name);
        await client.close();
        return names;
    } finally {
        if (previous === undefined) delete process.env.STEUER_WORKSPACE;
        else process.env.STEUER_WORKSPACE = previous;
        rmSync(dir, { recursive: true, force: true });
    }
}
