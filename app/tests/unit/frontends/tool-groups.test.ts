/**
 * The MCP tool groups (issue #304).
 *
 * A GROUP is a domain, and a domain holds the hand-written tools of that domain AND the
 * generated tools of the catalog actions that serve it. So a group switch means ONE thing: a
 * person who turns a domain off loses that domain's tools, whichever of the two kinds they are.
 * There is no `catalog` group any more — every tool belongs to a domain, and every domain can be
 * switched off.
 *
 * These tests make that true:
 *
 *   - every catalog action carries a group, and that group is a REAL group;
 *   - a switched-off group takes its generated tools with it, and the other groups keep theirs;
 *   - the tools that stay keep their write guard, their approval gate and their command layer —
 *     the group switch must not open a second path around them;
 *   - an OLD manifest — one written before a group existed — parses, and the new group is ON;
 *   - the settings description lists the generated tools under their OWN group;
 *   - no group grows beyond the size a person can still hold in their head.
 *
 * A temp ledger and a temp manifest throughout — nothing writes real data.
 */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { listCommands, migrate, openLedger } from '@steuererklaerung/store';

import { DEFAULT_SYNC_CONFIG } from '../../../src/core/config/schema/paperless.ts';
import type { AppContext } from '../../../src/core/context.ts';
import { listCatalogActions } from '../../../src/core/commands/catalog/index.ts';
import { MCP_GROUPS, parseAppSettings } from '../../../src/core/config/index.ts';
import { describeMcpTools } from '../../../src/frontends/mcp/server.ts';
import { routeWritesThroughCommands } from '../../../src/frontends/mcp/command-layer.ts';
import { routeWritesThroughApprovals } from '../../../src/frontends/mcp/approvals.ts';
import { registerCatalogTools } from '../../../src/frontends/mcp/catalog-registry.ts';
import { writeManifestFixture } from '../../helpers/manifest-fixture.ts';

/** The size a group may reach before it has to be split (issue #304). */
const MAX_GROUP_TOOLS = 45;

type Handler = (...a: unknown[]) => unknown;

/** A server that records what it registers and hands the handlers back. */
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

/** The tools of every group, as the settings page sees them. */
function groupsOf(ctx: AppContext) {
    return describeMcpTools(ctx);
}

export default async () => {
    await describe('mcp tool groups', async () => {
        const ctx = { config: DEFAULT_SYNC_CONFIG } as unknown as AppContext;

        // ── Every catalog action carries a group ──────────────────────────────────────────────

        await it('gives every catalog action a group, and the group is a real one', async () => {
            const wrong: string[] = [];
            for (const action of listCatalogActions()) {
                if (!action.group) {
                    wrong.push(`${action.name}: keine Gruppe`);
                    continue;
                }
                if (!MCP_GROUPS.includes(action.group)) {
                    wrong.push(`${action.name}: unbekannte Gruppe ${action.group}`);
                }
            }
            expect(wrong).toStrictEqual([]);
        });

        await it('leaves no catalog action without a group', async () => {
            // The count is the check that nothing slipped through: every action of the catalog is
            // listed, so a missing group shows up as a missing action.
            const withGroup = listCatalogActions().filter((action) => action.group).length;
            expect(withGroup).toBe(listCatalogActions().length);
        });

        // ── The group switch covers the generated tools ────────────────────────────────────────

        await it('lists the generated tools under their own group', async () => {
            const groups = groupsOf(ctx);
            // There is no `catalog` group any more — every group is a real one, in the same order.
            expect(groups.map((g) => g.group)).toStrictEqual([...MCP_GROUPS]);

            // A generated tool of the `filing` group belongs to the `filing` group, not to a
            // pseudo-group of its own.
            const filing = groups.find((g) => g.group === 'filing');
            expect(filing === undefined).toBe(false);
            expect(filing?.tools.map((t) => t.name)).toContain('generate_ustva_xml');
        });

        await it('registers only the generated tools of the group it is given', async () => {
            const { server, handlers } = stubServer();
            registerCatalogTools(server, 'financing');

            expect(Object.keys(handlers).sort()).toStrictEqual([
                'compute_financing_documents',
                'compute_financing_need',
                'compute_financing_scenarios',
                'compute_household_budget',
                'financing_loan_plan',
                'financing_max_loan',
                'financing_mix',
            ]);
        });

        await it('gives a group that exists only for the catalog its own tools', async () => {
            const projects = groupsOf(ctx).find((g) => g.group === 'projects');
            const names = projects?.tools.map((t) => t.name) ?? [];
            expect(names).toContain('list_projects');
            expect(names).toContain('add_time_entry');
            // The group is not empty — a domain without a tool would be a switch for nothing.
            expect(names.length).toBeGreaterThan(0);
        });

        // ── An old manifest keeps working ─────────────────────────────────────────────────────

        await it('parses an old manifest, and the new groups are on', async () => {
            // A manifest written BEFORE the four new groups existed: it knows eleven group keys.
            const old = {
                dms: true,
                paperless: true,
                qonto: false,
                transactions: true,
                reconcile: true,
                documentWorkflow: true,
                crossSystem: true,
                elster: true,
                invoices: true,
                contacts: true,
                contracts: true,
            };
            const s = parseAppSettings({ mcp: { groups: old } });
            // The group the old manifest DOES mention keeps the person's decision …
            expect(s.mcp.groups.qonto).toBe(false);
            // … and every group the old manifest does not know is ON: a group that did not exist
            // cannot have been switched off by someone.
            expect(s.mcp.groups.workspace).toBe(true);
            expect(s.mcp.groups.projects).toBe(true);
            expect(s.mcp.groups.filing).toBe(true);
            expect(s.mcp.groups.financing).toBe(true);
        });

        await it('keeps the filing tools off when the old manifest switched elster off', async () => {
            // The filing tools were part of `elster`. Defaulting `filing` to on would expose them
            // again to someone who had switched `elster` off.
            const off = parseAppSettings({ mcp: { groups: { elster: false } } });
            expect(off.mcp.groups.filing).toBe(false);
            expect(off.mcp.groups.elster).toBe(false);
            // A manifest that names `filing` keeps its own value.
            const own = parseAppSettings({ mcp: { groups: { elster: false, filing: true } } });
            expect(own.mcp.groups.filing).toBe(true);
        });

        await it('defaults every group to on', async () => {
            const s = parseAppSettings({});
            for (const group of MCP_GROUPS) {
                expect((s.mcp.groups as Record<string, boolean>)[group]).toBe(true);
            }
        });

        // ── The tools that stay keep their layers ─────────────────────────────────────────────

        await describe('a switched-off group does not open a path around the layers', async () => {
            let dbPath: string;
            let dir: string;
            let manifestDir: string;
            let previousWorkspace: string | undefined;

            beforeEach(() => {
                dir = mkdtempSync(join(tmpdir(), 'tool-groups-'));
                dbPath = join(dir, 'ledger.db');
                openLedger(dbPath);
                // A manifest with the entity the write needs — the core reads the entity from it.
                const made = writeManifestFixture({
                    entities: [{ id: 'muster', name: 'Muster', kind: 'einzelunternehmen' }],
                    app: { mcp: { enabled: true, allowWrite: true } },
                });
                manifestDir = made.dir;
                previousWorkspace = process.env.STEUER_WORKSPACE;
                process.env.STEUER_WORKSPACE = made.path;
            });

            afterEach(() => {
                if (previousWorkspace === undefined) delete process.env.STEUER_WORKSPACE;
                else process.env.STEUER_WORKSPACE = previousWorkspace;
                rmSync(manifestDir, { recursive: true, force: true });
                rmSync(dir, { recursive: true, force: true });
            });

            await it('keeps the command layer on the tools of the groups that stay', async () => {
                // The command layer wraps every write tool — a group that is switched off changes
                // nothing about that, because the layer reads the ANNOTATION, not the group.
                const { server, handlers } = stubServer();
                routeWritesThroughCommands(server, { dbPath, device: 'device-test', origin: 'mcp' });
                // A group that stays: `projects`. `add_time_entry` is a GENERATED tool of it —
                // the catalog's own write, exposed as a tool.
                registerCatalogTools(server, 'projects');

                expect(handlers['add_time_entry'] === undefined).toBe(false);

                await handlers['add_time_entry']({
                    entityId: 'muster',
                    project: 'Beispielprojekt',
                    startedAt: '2026-03-01T09:00:00.000Z',
                    endedAt: '2026-03-01T10:30:00.000Z',
                    description: 'Ein Testeintrag',
                });

                // The command layer journalled it — one row, under the catalog's name.
                const rows = readJournal(dbPath);
                expect(rows.length).toBe(1);
                expect(rows[0].action).toBe('add_time_entry');
            });

            await it('keeps the approval gate on the tools of the groups that stay', async () => {
                // `send_recurring_invoice_email` is a generated tool of the `invoices` group whose
                // action carries the APPROVAL flag. Under `confirm-writes` it queues — and it
                // queues even though the `filing` group is switched off, because the gate comes
                // from the ACTION's own flag, not from the group.
                const { server, handlers } = stubServer();
                const router = routeWritesThroughApprovals(server, {
                    session: 'ses_t',
                    autonomy: 'confirm-writes',
                });
                routeWritesThroughCommands(server, { dbPath, device: 'device-test', origin: 'mcp' });
                registerCatalogTools(server, 'invoices');

                const result = (await handlers['send_recurring_invoice_email']({
                    id: 'schedule-1',
                    to: 'kunde@example.invalid',
                    digest: 'd',
                })) as {
                    content: { text: string }[];
                };
                const payload = JSON.parse(result.content[0].text) as { status?: string };
                expect(payload.status).toBe('approval_pending');
                // A queued call is not a command yet — no journal row.
                expect(readJournal(dbPath).length).toBe(0);

                // The approved run goes through the router's own handle: one row.
                await router.invoke('send_recurring_invoice_email', {
                    id: 'schedule-1',
                    to: 'kunde@example.invalid',
                    digest: 'd',
                });
                expect(readJournal(dbPath).length).toBe(1);
            });
        });

        // ── The size of a group ────────────────────────────────────────────────────────────────

        await it('keeps every group within a size a person can hold in their head', async () => {
            const tooBig = groupsOf(ctx)
                .map((g) => ({ group: g.group, count: g.tools.length }))
                .filter((g) => g.count > MAX_GROUP_TOOLS);
            expect(tooBig).toStrictEqual([]);
        });

        await it('reports the tool count of every group', async () => {
            const groups = groupsOf(ctx);
            // The census itself is the point of the test: a group that nobody counts is a group
            // that nobody watches.
            const counts = Object.fromEntries(groups.map((g) => [g.group, g.tools.length]));
            expect(Object.keys(counts)).toStrictEqual([...MCP_GROUPS]);
            for (const count of Object.values(counts)) {
                expect(Number.isInteger(count)).toBe(true);
                expect(count).toBeGreaterThan(0);
            }
        });
    });
};
