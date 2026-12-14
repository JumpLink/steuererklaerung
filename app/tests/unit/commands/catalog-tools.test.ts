/**
 * The catalog behind the MCP server (ADR 0006 step 1d-mcp).
 *
 * The catalog is the ONE list of the core writes; the MCP server has its own tools. The coverage
 * table says what the server already does of the catalog, and these tests make that table
 * trustworthy:
 *
 *   - every catalog action is in EXACTLY ONE state — covered, generated or exempt;
 *   - every `covered` name is a tool the server really registers;
 *   - the three MANDATORY exemptions hold: no action that carries a secret is generated, no
 *     twin of an approval-gated or withheld tool is generated, and no PERSON-ONLY action is
 *     generated — the person-only rule is derived from the action's own flag;
 *   - a generated tool appears in the REAL server's tool list with the catalog's description and
 *     schema;
 *   - a generated tool's call writes the change and leaves EXACTLY ONE journal row, under the
 *     catalog's name;
 *   - the autonomy levels still apply to a generated tool: `read-only` blocks it, `confirm-writes`
 *     queues it, and the approved run journals once.
 *
 * A temp ledger and a temp manifest throughout — nothing writes real data.
 */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { listCommands, migrate, openLedger } from '@steuererklaerung/store';

import { writeManifestFixture } from '../../helpers/manifest-fixture.ts';
import { DEFAULT_SYNC_CONFIG } from '../../../src/core/config/schema/paperless.ts';
import type { AppContext } from '../../../src/core/context.ts';
import { CATALOG, listCatalogActions } from '../../../src/core/commands/catalog/index.ts';
import { clearActions, getAction } from '../../../src/core/commands/registry.ts';
import { resetDeviceIdCache } from '../../../src/core/commands/device.ts';
import {
    APPROVAL_TOOLS,
    WITHHELD_TOOLS,
    clearCatalogToolTiers,
    writeTierOf,
} from '../../../src/core/actions/assistant/write-tiers.ts';
import { needsApproval } from '../../../src/core/actions/assistant/autonomy.ts';
import { isPersonOnly, personOnlyFieldPaths, personOnlyReasonOf } from '../../../src/core/commands/catalog/risks.ts';
import {
    CATALOG_COVERAGE,
    coveredActions,
    exemptActions,
    generatedActions,
    mayBeGenerated,
    personOnlyExemptions,
    secretBearingActions,
    twinsOf,
} from '../../../src/frontends/mcp/catalog-tools.ts';
import { registerAllCatalogTools } from '../../../src/frontends/mcp/catalog-registry.ts';
import { createMcpServerWithTools, describeMcpTools } from '../../../src/frontends/mcp/server.ts';
import { routeWritesThroughCommands } from '../../../src/frontends/mcp/command-layer.ts';
import { routeWritesThroughApprovals } from '../../../src/frontends/mcp/approvals.ts';
import { mcpError, mcpSuccess } from '../../../src/frontends/mcp/types.ts';

type Handler = (...a: unknown[]) => unknown;

/**
 * The action the tests call: a GENERATED one, local (the ledger only) and with a schema that
 * needs nothing but the ledger — so the test can prove that the change really landed.
 */
const ACTION = 'add_time_entry';

/** The action's arguments for a call that writes one time entry. */
const ARGS = {
    entityId: 'muster',
    project: 'Beispielprojekt',
    startedAt: '2026-03-01T09:00:00.000Z',
    endedAt: '2026-03-01T10:30:00.000Z',
    description: 'Ein Testeintrag',
};

/** A server that records the tools instead of serving them. */
function stubServer() {
    const handlers: Record<string, Handler> = {};
    const configs: Record<string, unknown> = {};
    const server = {
        registerTool: (name: string, config: unknown, cb: Handler) => {
            handlers[name] = cb;
            configs[name] = config;
            return undefined;
        },
    } as unknown as McpServer;
    return { server, handlers, configs };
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

/** The catalog's own names, sorted. */
const catalogNames = () =>
    listCatalogActions()
        .map((a) => a.name)
        .sort();

export default async () => {
    await describe('catalog tools', async () => {
        let dir = '';
        let dbPath = '';
        let manifestDir = '';
        let previousWorkspace: string | undefined;
        let previousAssistant: string | undefined;
        let previousAutonomy: string | undefined;

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'catalog-tools-'));
            dbPath = join(dir, 'ledger.db');
            resetDeviceIdCache();
            clearActions();
            clearCatalogToolTiers();
            // A manifest with every group on and the write tools allowed — the server reads the
            // manifest for its own exposure, so a real server needs a real (temp) manifest.
            const made = writeManifestFixture({
                entities: [{ id: 'muster', name: 'Muster', kind: 'einzelunternehmen' }],
                app: { mcp: { enabled: true, allowWrite: true } },
            });
            manifestDir = made.dir;
            previousWorkspace = process.env.STEUER_WORKSPACE;
            process.env.STEUER_WORKSPACE = made.path;
            previousAssistant = process.env.STEUER_ASSISTANT;
            previousAutonomy = process.env.STEUER_ASSISTANT_AUTONOMY;
            delete process.env.STEUER_ASSISTANT;
            delete process.env.STEUER_ASSISTANT_AUTONOMY;
        });
        afterEach(() => {
            if (previousWorkspace === undefined) delete process.env.STEUER_WORKSPACE;
            else process.env.STEUER_WORKSPACE = previousWorkspace;
            if (previousAssistant === undefined) delete process.env.STEUER_ASSISTANT;
            else process.env.STEUER_ASSISTANT = previousAssistant;
            if (previousAutonomy === undefined) delete process.env.STEUER_ASSISTANT_AUTONOMY;
            else process.env.STEUER_ASSISTANT_AUTONOMY = previousAutonomy;
            rmSync(dir, { recursive: true, force: true });
            rmSync(manifestDir, { recursive: true, force: true });
            clearActions();
            clearCatalogToolTiers();
        });

        // ── The coverage table ─────────────────────────────────────────────────────────────────

        await it('puts every catalog action in exactly one state', async () => {
            const names = catalogNames();
            const table = Object.keys(CATALOG_COVERAGE).sort();
            // No action may be forgotten, and the table may not name something that is not there.
            expect(table).toStrictEqual(names);
            // Exactly one state each: the table is keyed by name, so a name can only be one entry.
            for (const name of names) {
                expect(['covered', 'generated', 'exempt']).toContain(CATALOG_COVERAGE[name].state);
            }
            expect(coveredActions().length + generatedActions().length + exemptActions().length).toBe(names.length);
        });

        await it('names a real tool for every covered action', async () => {
            // The real list comes from the real registration code — a second hand-written list
            // would drift exactly like the table does.
            const registered = describeMcpTools({ config: DEFAULT_SYNC_CONFIG } as unknown as AppContext)
                .flatMap((group) => group.tools)
                .map((tool) => tool.name);
            const wrong = coveredActions().filter((name) => {
                const coverage = CATALOG_COVERAGE[name];
                if (coverage.state !== 'covered') return true;
                return !registered.includes(coverage.tool);
            });
            expect(wrong).toStrictEqual([]);
        });

        await it('generates no action whose input carries a secret', async () => {
            // DERIVED from the schemas, so a new secret field is caught when it appears.
            const secret = secretBearingActions();
            expect(secret.length).toBeGreaterThan(0);
            for (const name of secret) {
                expect(CATALOG_COVERAGE[name].state).not.toBe('generated');
                expect(mayBeGenerated(name)).toBe(false);
            }
        });

        await it('generates no twin of an approval-gated or withheld tool', async () => {
            // ADR 0008: a second, ungated door to the same write would let an agent decide alone
            // what the person reserved.
            for (const name of catalogNames()) {
                const twins = twinsOf(name);
                if (twins.length === 0) continue;
                expect(CATALOG_COVERAGE[name].state).not.toBe('generated');
                expect(mayBeGenerated(name)).toBe(false);
            }
            // The two that are actually there — so the rule is not vacuous.
            // `cancel_outgoing_invoice` is no twin: the hand-written tool is gone (issue #304,
            // step 2c, PR 5), and the action carries the APPROVAL flag itself.
            expect(twinsOf('cancel_outgoing_invoice')).toStrictEqual([]);
            expect(twinsOf('submit_filing')).toStrictEqual(['submit_filing']);
            expect(twinsOf('sign_off_filing')).toStrictEqual(['sign_off_filing']);
            // The gated tools the catalog has no action for stay untouched: no action, no twin.
            for (const tool of APPROVAL_TOOLS) {
                if (!CATALOG[tool]) expect(twinsOf(tool)).toStrictEqual([]);
            }
        });

        await it('gives every exempt action a reason an agent could read', async () => {
            for (const name of exemptActions()) {
                const coverage = CATALOG_COVERAGE[name];
                expect(coverage.state).toBe('exempt');
                const reason = (coverage as { reason: string }).reason;
                expect(typeof reason).toBe('string');
                expect(reason.trim().length).toBeGreaterThan(20);
            }
        });

        // ── The person-only writes ─────────────────────────────────────────────────────────────

        await it('generates no person-only action', async () => {
            // ADR 0008: an agent that may change the gate governs itself, and an agent that may
            // move the backup recipient holds the key to the data. The exemption is DERIVED from
            // the action's own flag, so the table cannot hand it out.
            const personOnly = personOnlyExemptions();
            // The rule is not vacuous: the three self-governance holes and the consent are in it.
            expect(personOnly.length).toBeGreaterThan(0);
            for (const { name } of personOnly) {
                expect(CATALOG_COVERAGE[name].state).not.toBe('generated');
                expect(mayBeGenerated(name)).toBe(false);
                expect(generatedActions().includes(name)).toBe(false);
                expect(exemptActions().includes(name)).toBe(true);
            }
            // The three the review named, plus the privacy acknowledgement.
            const names = personOnly.map((entry) => entry.name);
            expect(names).toContain('decide_approval_request');
            expect(names).toContain('save_app_settings');
            expect(names).toContain('patch_user_settings');
            expect(names).toContain('acknowledge_privacy');
        });

        await it('keeps the person-only tools out of the real server', async () => {
            // The real server's own list — not the coverage table. A person-only action must not
            // reach the agent, however it is reached.
            const server = createMcpServerWithTools({
                config: DEFAULT_SYNC_CONFIG,
            } as unknown as AppContext);
            const client = new Client({ name: 'test', version: '1' });
            const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
            await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

            const listed = await client.listTools();
            const names = listed.tools.map((tool) => tool.name);
            for (const forbidden of [
                'decide_approval_request',
                'save_app_settings',
                'patch_user_settings',
                'acknowledge_privacy',
            ]) {
                expect(names.includes(forbidden)).toBe(false);
            }
            // And no OTHER person-only action slips in either — except the two that a
            // hand-written tool of the same name already does (`sign_off_filing`,
            // `submit_filing`): those are WITHHELD from the assistant and are the person's own
            // confirmation, so the plain server may name them.
            for (const { name } of personOnlyExemptions()) {
                if (WITHHELD_TOOLS.includes(name as (typeof WITHHELD_TOOLS)[number])) continue;
                expect(names.includes(name)).toBe(false);
            }

            await client.close();
        });

        await it('keeps the person-only tools out of the assistant server', async () => {
            // The assistant's own server: the withheld tools are not even listed there. So no
            // person-only action reaches the agent — neither the generated ones nor the two
            // hand-written ones.
            process.env.STEUER_ASSISTANT = '1';
            const server = createMcpServerWithTools({
                config: DEFAULT_SYNC_CONFIG,
            } as unknown as AppContext);
            const client = new Client({ name: 'test', version: '1' });
            const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
            await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

            const listed = await client.listTools();
            const names = listed.tools.map((tool) => tool.name);
            for (const { name } of personOnlyExemptions()) {
                expect(names.includes(name)).toBe(false);
            }
            for (const forbidden of [
                'decide_approval_request',
                'save_app_settings',
                'patch_user_settings',
                'acknowledge_privacy',
            ]) {
                expect(names.includes(forbidden)).toBe(false);
            }

            await client.close();
        });

        await it('makes every action with a self-governing field person-only', async () => {
            // DERIVED from the schema: an action whose input carries `autonomy`, `approval`,
            // `recipient` or `mcp` decides what the assistant may do — or where the data goes —
            // so it must be person-only. The check walks the paths, so a nested field counts too.
            const paths = personOnlyFieldPaths('save_app_settings');
            expect(paths).toContain('settings.assistant.autonomy');
            expect(paths).toContain('settings.mcp');
            for (const name of catalogNames()) {
                if (personOnlyFieldPaths(name).length === 0) continue;
                expect(isPersonOnly(name)).toBe(true);
                expect(personOnlyReasonOf(name)).not.toBe(null);
            }
        });

        await it('gives every person-only action its reason', async () => {
            // The flag says "no", the reason says why — and the reason is what a reader checks
            // when the rule is questioned.
            for (const { name, reason } of personOnlyExemptions()) {
                expect(reason.trim().length).toBeGreaterThan(20);
                expect(isPersonOnly(name)).toBe(true);
            }
        });

        // ── The generated tools in the real server ─────────────────────────────────────────────

        await it('registers every generated action as a tool of the real server', async () => {
            const tools = describeMcpTools({ config: DEFAULT_SYNC_CONFIG } as unknown as AppContext).flatMap(
                (group) => group.tools,
            );
            const byName = new Map(tools.map((tool) => [tool.name, tool]));
            for (const name of generatedActions()) {
                const tool = byName.get(name);
                expect(tool === undefined).toBe(false);
                // The description is the CATALOG's — the one source for every frontend.
                expect(tool?.description).toBe(CATALOG[name].description);
                // Every catalog action is a write — unless it is a READ (ADR 0006 step 2b): a read
                // changes nothing, so its tool says so and the command layer leaves it alone.
                expect(tool?.readOnly).toBe(CATALOG[name].effects === 'read');
            }
        });

        await it('registers a generated tool with the catalog schema and description', async () => {
            const server = createMcpServerWithTools({
                config: DEFAULT_SYNC_CONFIG,
            } as unknown as AppContext);
            const client = new Client({ name: 'test', version: '1' });
            const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
            await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

            const listed = await client.listTools();
            const tool = listed.tools.find((t) => t.name === ACTION);
            expect(tool === undefined).toBe(false);
            if (!tool) throw new Error('the generated tool is not registered');
            expect(tool.description).toBe(CATALOG[ACTION].description);
            // The schema is the action's own shape — so a caller sees the catalog's fields.
            const properties = (tool.inputSchema as { properties?: Record<string, unknown> }).properties ?? {};
            expect(Object.keys(properties).sort()).toStrictEqual(Object.keys(CATALOG[ACTION].input.shape).sort());

            await client.close();
        });

        // ── One row, under the catalog name ────────────────────────────────────────────────────

        await it('journals a generated tool’s call once, under the catalog name', async () => {
            const { server, handlers } = stubServer();
            routeWritesThroughCommands(server, { dbPath, device: 'device-test', origin: 'mcp' });
            registerAllCatalogTools(server);

            expect(handlers[ACTION] === undefined).toBe(false);

            const result = (await handlers[ACTION](ARGS)) as { content: { text: string }[] };
            expect(result.content[0].text.length).toBeGreaterThan(0);

            const rows = readJournal(dbPath);
            expect(rows.length).toBe(1);
            // The CATALOG name — not a tool name, and not the command layer's own.
            expect(rows[0].action).toBe(ACTION);
            expect(rows[0].origin).toBe('mcp');
            expect(rows[0].status).toBe('accepted');
        });

        await it('takes the effects from the catalog, not from the tool table', async () => {
            // `add_time_entry` is `local` in the catalog. `TOOL_EFFECTS` knows only the
            // hand-written tools, so a generated tool that fell back to it would run as
            // `external` and lose the atomicity of its journal row.
            const { server } = stubServer();
            routeWritesThroughCommands(server, { dbPath, device: 'device-test', origin: 'mcp' });
            registerAllCatalogTools(server);

            const action = getAction(ACTION);
            expect(action?.effects).toBe('local');
            expect(action?.description).toBe(CATALOG[ACTION].description);
        });

        await it('writes the change a generated tool makes', async () => {
            const { server, handlers } = stubServer();
            routeWritesThroughCommands(server, { dbPath, device: 'device-test', origin: 'mcp' });
            registerAllCatalogTools(server);

            await handlers[ACTION](ARGS);

            // The change is really there — the catalog action did the work, not a stub.
            const db = openLedger(dbPath);
            try {
                migrate(db);
                const rows = db.prepare('SELECT COUNT(*) AS n FROM time_entries WHERE entity_id = ?').get('muster') as {
                    n: number;
                };
                expect(rows.n).toBe(1);
            } finally {
                db.close();
            }
        });

        // ── The autonomy levels ────────────────────────────────────────────────────────────────

        await it('blocks a generated tool under the read-only autonomy', async () => {
            // The assistant's own server: under `read-only` it exposes no write tool at all —
            // not a hand-written one and not a generated one.
            process.env.STEUER_ASSISTANT = '1';
            process.env.STEUER_ASSISTANT_AUTONOMY = 'read-only';
            const server = createMcpServerWithTools({
                config: DEFAULT_SYNC_CONFIG,
            } as unknown as AppContext);
            const client = new Client({ name: 'test', version: '1' });
            const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
            await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

            const listed = await client.listTools();
            expect(listed.tools.find((t) => t.name === ACTION)).toBe(undefined);

            await client.close();
        });

        await it('queues a generated tool under the confirm-writes autonomy, and journals once', async () => {
            const { server, handlers } = stubServer();
            const router = routeWritesThroughApprovals(server, {
                session: 'ses_t',
                autonomy: 'confirm-writes',
            });
            routeWritesThroughCommands(server, { dbPath, device: 'device-test', origin: 'mcp' });
            registerAllCatalogTools(server);

            const result = (await handlers[ACTION](ARGS)) as { content: { text: string }[] };
            const payload = JSON.parse(result.content[0].text) as { status?: string };
            // Queued, not run.
            expect(payload.status).toBe('approval_pending');
            // A queued call is not a command yet.
            expect(readJournal(dbPath).length).toBe(0);

            // The approved run goes through the router's own handle: one row.
            await router.invoke(ACTION, ARGS);
            const rows = readJournal(dbPath);
            expect(rows.length).toBe(1);
            expect(rows[0].action).toBe(ACTION);
        });

        await it('gives every generated tool a tier, so confirm-writes can ask', async () => {
            const { server } = stubServer();
            registerAllCatalogTools(server);
            for (const name of generatedActions()) {
                // A generated WRITE has a tier. A generated READ (ADR 0006 step 2b) has NONE: it
                // changes nothing, so there is nothing to back up, nothing to log and nothing to
                // approve — a tier would say "this is a write" and under `confirm-writes` that
                // would put a plain question to the person.
                if (CATALOG[name].effects === 'read') {
                    expect(writeTierOf(name)).toBe(null);
                    continue;
                }
                expect(writeTierOf(name)).not.toBe(null);
            }
            // A generated tool is autonomous: it is a core write with no hand-written tool, and
            // the backup before the session's first write is what makes it tolerable.
            expect(writeTierOf(ACTION)).toBe('autonomous');
        });

        await it('keeps the approval gate of a generated tool, even under the autonomous level', async () => {
            // `send_recurring_invoice_email` is a generated tool — but the action behind it carries
            // the APPROVAL flag, because the mail goes out in the business's name. Under
            // `autonomous` every other write runs on its own; this one must still wait for the
            // person. The gate comes from the ACTION's flag, not from a name list in the router.
            const { server, handlers } = stubServer();
            const router = routeWritesThroughApprovals(server, {
                session: 'ses_t',
                autonomy: 'autonomous',
            });
            routeWritesThroughCommands(server, { dbPath, device: 'device-test', origin: 'mcp' });
            registerAllCatalogTools(server);

            // The action carries the flag …
            expect(CATALOG['send_recurring_invoice_email'].approval).toBe(true);
            // … so the tier is `approval`, not `autonomous` …
            expect(writeTierOf('send_recurring_invoice_email')).toBe('approval');
            // … and the router asks.
            expect(needsApproval('send_recurring_invoice_email', 'autonomous')).toBe(true);
            // A plain generated write is still autonomous — the flag is what makes the difference.
            expect(needsApproval(ACTION, 'autonomous')).toBe(false);

            // The call QUEUES: nothing is sent, nothing is journaled.
            const result = (await handlers['send_recurring_invoice_email']({ id: 'schedule-1' })) as {
                content: { text: string }[];
            };
            const payload = JSON.parse(result.content[0].text) as { status?: string };
            expect(payload.status).toBe('approval_pending');
            expect(readJournal(dbPath).length).toBe(0);

            // The approved run goes through the router's own handle: one row.
            await router.invoke('send_recurring_invoice_email', { id: 'schedule-1' });
            expect(readJournal(dbPath).length).toBe(1);
        });

        await it('never generates a tool that a gated tool already does', async () => {
            const generated = generatedActions();
            for (const tool of [...APPROVAL_TOOLS, ...WITHHELD_TOOLS]) {
                expect(generated.includes(tool)).toBe(false);
            }
        });

        // ── The error shape ────────────────────────────────────────────────────────────────────

        await it('answers a failed generated tool with an MCP error', async () => {
            // Without the command layer: the tool catches what the action throws and answers with
            // an MCP error — `isError: true` and the reason in the text.
            const { server, handlers } = stubServer();
            registerAllCatalogTools(server);

            const failed = (await handlers[ACTION]({ entityId: 'muster' })) as {
                isError?: boolean;
                content: { text: string }[];
            };
            expect(failed.isError).toBe(true);
            expect(failed.content[0].text.length).toBeGreaterThan(0);
        });

        await it('refuses an input that does not fit the catalog schema, and journals it as rejected', async () => {
            const { server, handlers } = stubServer();
            routeWritesThroughCommands(server, { dbPath, device: 'device-test', origin: 'mcp' });
            registerAllCatalogTools(server);

            // The command layer validates against the CATALOG's schema, so a field the action
            // needs but the caller left out never reaches the action.
            await handlers[ACTION]({ entityId: 'muster' });

            const rows = readJournal(dbPath);
            expect(rows.length).toBe(1);
            expect(rows[0].status).toBe('rejected');
            expect(String(rows[0].answer ?? '')).toContain(ACTION);
        });

        // The helpers the rest of the server uses.
        await it('builds the MCP shapes the server expects', async () => {
            expect(mcpSuccess({ a: 1 }).content[0].type).toBe('text');
            expect(mcpError('nope').isError).toBe(true);
        });
    });
};
