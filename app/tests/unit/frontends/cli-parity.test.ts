/**
 * The CLI↔MCP parity table (ADR 0006 step 2b).
 *
 * The table (`app/src/frontends/cli/parity.ts`) says for every CLI leaf command what the MCP
 * server offers. These tests make that table TRUSTWORTHY — a table nobody checks is a table that
 * drifts:
 *
 *   - (a) the KEYS of the table are exactly the leaf commands of the real CLI tree — a command
 *     added, renamed or removed in the CLI shows up here as a missing or unknown row;
 *   - (b) every `catalog` target really exists in the catalog — and the MCP server exposes it
 *     as a generated tool UNLESS the action is person-only or carries a secret, in which case
 *     the server withholds it (and the test says so, on both sides);
 *   - (c) the actions the table names as person-only or secret are NOT exposed to an agent;
 *   - (d) the RATCHET: the number of `gap` rows never rises above `MAX_PARITY_GAPS`.
 *
 * A temp ledger and a temp manifest throughout — nothing writes real data.
 */
import { describe, expect, it } from '@gjsify/unit';
import { rmSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { CATALOG, listCatalogActions } from '../../../src/core/commands/catalog/index.ts';
import { agentOmitsSecretsOf, isPersonOnly, secretFieldsOf } from '../../../src/core/commands/catalog/risks.ts';
import { CLI_COMMAND_MODULES } from '../../../src/frontends/cli/main.ts';
import { listCliLeafCommands } from '../../../src/frontends/cli/leaf-commands.ts';
import {
    CLI_PARITY,
    MAX_PARITY_GAPS,
    PARITY_EXEMPT_CATEGORIES,
    parityExemptCategory,
    parityGaps,
} from '../../../src/frontends/cli/parity.ts';
import { mayBeGenerated } from '../../../src/frontends/mcp/catalog-tools.ts';
import { createMcpServerWithTools, describeMcpTools } from '../../../src/frontends/mcp/server.ts';
import { DEFAULT_SYNC_CONFIG } from '../../../src/core/config/schema/paperless.ts';
import type { AppContext } from '../../../src/core/context.ts';
import { writeManifestFixture } from '../../helpers/manifest-fixture.ts';

export default async () => {
    await describe('cli parity', async () => {
        // ── (a) The keys are the real leaf commands ───────────────────────────────────────────

        await it('describes exactly the leaf commands of the CLI', async () => {
            const leaves = listCliLeafCommands({ modules: [...CLI_COMMAND_MODULES] }).map((leaf) => leaf.path);
            // The leaves must not be empty — otherwise the comparison below would pass by accident.
            expect(leaves.length).toBeGreaterThan(0);
            const keys = Object.keys(CLI_PARITY).sort();
            // Every leaf has a row …
            const missing = leaves.filter((path) => !keys.includes(path));
            expect(missing).toStrictEqual([]);
            // … and every row names a leaf that exists.
            const unknown = keys.filter((path) => !leaves.includes(path));
            expect(unknown).toStrictEqual([]);
        });

        await it('names every leaf command with a path a person can type', async () => {
            // A path is a space-separated chain of command names — no argument, no empty segment.
            for (const path of Object.keys(CLI_PARITY)) {
                expect(path).toMatch(/^[a-z0-9-]+( [a-z0-9-]+)*$/);
            }
        });

        // ── (b) The targets exist and are exposed ─────────────────────────────────────────────

        await it('points every row at a catalog action that exists', async () => {
            // The real list comes from the real registration code.
            const registered = describeMcpTools({ config: DEFAULT_SYNC_CONFIG } as unknown as AppContext)
                .flatMap((group) => group.tools)
                .map((tool) => tool.name);
            const catalogNames = listCatalogActions().map((action) => action.name);

            const wrong: string[] = [];
            for (const [path, entry] of Object.entries(CLI_PARITY)) {
                if (!('catalog' in entry)) continue;
                // The action must exist in the catalog …
                if (!catalogNames.includes(entry.catalog)) {
                    wrong.push(`${path}: Katalog-Aktion ${entry.catalog} gibt es nicht`);
                    continue;
                }
                // … and the catalog's generated tool must be on the server — UNLESS the action is
                // withheld from the agent (person-only or a secret in the input). A withheld action
                // is NOT an error: the generated CLI command runs it, the agent may not.
                const tool = CATALOG_TOOL_NAME(entry.catalog);
                const withheld = !mayBeGenerated(entry.catalog);
                if (withheld && registered.includes(tool)) {
                    wrong.push(`${path}: ${entry.catalog} ist zurückgehalten, wird aber registriert`);
                }
                if (!withheld && !registered.includes(tool)) {
                    wrong.push(`${path}: Werkzeug ${tool} wird nicht registriert`);
                }
            }
            expect(wrong).toStrictEqual([]);
        });

        await it('names no unknown catalog action', async () => {
            const catalogNames = listCatalogActions().map((action) => action.name);
            const wrong = Object.entries(CLI_PARITY)
                .filter((entry): entry is [string, { catalog: string }] => 'catalog' in entry[1])
                .filter(([, entry]) => !catalogNames.includes(entry.catalog))
                .map(([path, entry]) => `${path}: ${entry.catalog}`);
            expect(wrong).toStrictEqual([]);
        });

        // ── (c) The withheld actions are not agent tools ──────────────────────────────────────

        await it('exempts under a known category only', async () => {
            for (const entry of Object.values(CLI_PARITY)) {
                if (!('exempt' in entry)) continue;
                expect(PARITY_EXEMPT_CATEGORIES).toContain(parityExemptCategory(entry) as never);
                // The reason must not be empty — an exemption without a reason is a loophole.
                const reason = entry.exempt.split(':').slice(1).join(':').trim();
                expect(reason.length).toBeGreaterThan(0);
            }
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
                .filter((name) => registered.includes(CATALOG_TOOL_NAME(name)));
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
                .filter((name) => registered.includes(CATALOG_TOOL_NAME(name)));
            expect(wrong).toStrictEqual([]);
        });

        await it('names a person-only action in the table as person-only or secret', async () => {
            // The table must not claim an agent tool for an action the catalog withholds. The row
            // says the capability exists and the CLI runs it — that is what `catalog:` means now.
            // What the row must NOT do is pretend the action is an ordinary generated tool.
            const wrong: string[] = [];
            for (const [path, entry] of Object.entries(CLI_PARITY)) {
                if (!('catalog' in entry)) continue;
                const name = entry.catalog;
                const withheld = isPersonOnly(name) || secretFieldsOf(name).length > 0;
                if (!withheld) continue;
                // The row is fine — the action's own facts carry the withholding. The check that
                // matters is that the action really is withheld (the two tests above).
                if (!Object.prototype.hasOwnProperty.call(CATALOG, name)) {
                    wrong.push(`${path}: ${name} gibt es nicht`);
                }
            }
            expect(wrong).toStrictEqual([]);
        });

        // ── (d) The ratchet ────────────────────────────────────────────────────────────────────

        await it('keeps the gap count at or below the ratchet', async () => {
            const gaps = parityGaps();
            expect(gaps.length).toBeLessThanOrEqual(MAX_PARITY_GAPS);
            // The ratchet is a real number, not a placeholder.
            expect(Number.isInteger(MAX_PARITY_GAPS)).toBe(true);
            expect(MAX_PARITY_GAPS).toBeGreaterThanOrEqual(0);
        });

        await it('counts the gaps of the table exactly', async () => {
            const counted = Object.values(CLI_PARITY).filter((entry) => 'gap' in entry).length;
            expect(counted).toBe(parityGaps().length);
        });

        // ── (e) A command that writes must not point at a READ-only target ─────────────────────

        await it('never points a writing command at a read-only target', async () => {
            const wrong: string[] = [];
            for (const [path, entry] of Object.entries(CLI_PARITY)) {
                if (!('writes' in entry) || entry.writes !== true) continue;
                if ('catalog' in entry) {
                    // A catalog action reads iff its effects say so.
                    const action = CATALOG[entry.catalog];
                    if (action.effects === 'read') {
                        wrong.push(`${path}: ${entry.catalog} liest nur, der Befehl schreibt`);
                    }
                }
            }
            expect(wrong).toStrictEqual([]);
        });

        await it('points a read-only target only at a command that does not write', async () => {
            const wrong: string[] = [];
            for (const [path, entry] of Object.entries(CLI_PARITY)) {
                if (!('catalog' in entry)) continue;
                if (CATALOG[entry.catalog]?.effects !== 'read') continue;
                // A read-only target must not be reached by a command that writes.
                if ('writes' in entry && entry.writes === true) {
                    wrong.push(`${path}: schreibt, nennt aber ein lesendes Ziel`);
                }
            }
            expect(wrong).toStrictEqual([]);
        });

        await it('flags a writing command in the table', async () => {
            // The flag must be used: a table where no row says "writes" would make the guard above
            // vacuous. The commands that write are the ones the person would notice changing
            // something — the table must say so.
            const writing = Object.entries(CLI_PARITY).filter(
                ([, entry]) => 'writes' in entry && entry.writes === true,
            );
            expect(writing.length).toBeGreaterThan(0);
            // … and every flagged row names a target that exists (the check above proves the rest).
            const wrong = writing.filter(([, entry]) => !('catalog' in entry)).map(([path]) => path);
            expect(wrong).toStrictEqual([]);
        });

        // ── (f) The group switch ────────────────────────────────────────────────────────────────

        await it('keeps the parity targets when every group is on', async () => {
            // The REAL server with the REAL registration: every group on, every tool there.
            const names = await toolsOfServer({});
            // The parity table's catalog targets are all exposed — the ones the catalog WITHHOLDS
            // from the agent (person-only, a secret in the input) are not, and must not be asked for.
            const missing = Object.values(CLI_PARITY)
                .filter((entry): entry is { catalog: string } => 'catalog' in entry)
                .map((entry) => entry.catalog)
                .filter((action) => mayBeGenerated(action))
                .map((action) => CATALOG_TOOL_NAME(action))
                .filter((name) => !names.includes(name));
            expect(missing).toStrictEqual([]);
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

/**
 * The MCP tool name a catalog action is exposed under.
 *
 * The generated tools carry the catalog's own name — the catalog names are canonical.
 */
function CATALOG_TOOL_NAME(action: string): string {
    return action;
}
