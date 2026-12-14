/**
 * The guards of an ACTION (issue #304, step 2c, PR 0).
 *
 * Every MCP tool is going to come from the catalog, so every guard a hand-written tool carries
 * has to be a property of the catalog ACTION first: the tax capability, the row-hash
 * precondition, the approval gate, the self-queueing flag, the effects, the group and the
 * annotations. Two kinds of test make that true:
 *
 *   - PAIR tests compare each hand-written tool with the action that stands for it
 *     (`handCounterpartOf`): whatever the tool guards, the action guards the same — so deleting
 *     the tool later loses nothing;
 *   - BEHAVIOUR tests run the guard on a GENERATED tool. The counterparts are `covered` today, so
 *     the tests flip their coverage to `generated` for the length of one test and restore it.
 *
 * A temp ledger and a temp manifest throughout — nothing writes real data.
 */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { migrate, openLedger, rowHash, upsertContact, listCommands } from '@steuererklaerung/store';

import { writeManifestFixture } from '../../helpers/manifest-fixture.ts';
import { DEFAULT_SYNC_CONFIG } from '../../../src/core/config/schema/paperless.ts';
import { MCP_GROUPS } from '../../../src/core/config/index.ts';
import type { AppContext } from '../../../src/core/context.ts';
import { CATALOG, listCatalogActions } from '../../../src/core/commands/catalog/index.ts';
import { clearActions } from '../../../src/core/commands/registry.ts';
import { resetDeviceIdCache } from '../../../src/core/commands/device.ts';
import {
    APPROVAL_TOOLS,
    SELF_QUEUEING_TOOLS,
    WITHHELD_TOOLS,
    clearCatalogToolTiers,
} from '../../../src/core/actions/assistant/write-tiers.ts';
import { needsApproval } from '../../../src/core/actions/assistant/autonomy.ts';
import {
    CATALOG_COVERAGE,
    handCounterpartOf,
    twinsOf,
    type CatalogCoverage,
} from '../../../src/frontends/mcp/catalog-tools.ts';
import { registerAllCatalogTools } from '../../../src/frontends/mcp/catalog-registry.ts';
import { GROUP_REGISTRARS } from '../../../src/frontends/mcp/server.ts';
import { routeWritesThroughCommands, TOOL_EFFECTS } from '../../../src/frontends/mcp/command-layer.ts';
import { routeWritesThroughApprovals } from '../../../src/frontends/mcp/approvals.ts';
import { guardTaxOnlyTools, TAX_ONLY_TOOLS } from '../../../src/frontends/mcp/tax-guard.ts';

type Handler = (...a: unknown[]) => unknown;
type ToolResult = { isError?: boolean; content: { text: string }[] };

/** A server that records the tools — the handler and the config the SDK would have seen. */
function stubServer() {
    const handlers: Record<string, Handler> = {};
    const configs: Record<string, { annotations?: Record<string, unknown>; inputSchema?: Record<string, unknown> }> =
        {};
    const server = {
        registerTool: (name: string, config: unknown, cb: Handler) => {
            handlers[name] = cb;
            configs[name] = config as (typeof configs)[string];
            return undefined;
        },
    } as unknown as McpServer;
    return { server, handlers, configs };
}

/** Run `fn` with these actions exposed as generated tools, then put the coverage back. */
async function asGenerated<T>(names: string[], fn: () => Promise<T> | T): Promise<T> {
    const saved: Record<string, CatalogCoverage> = {};
    for (const name of names) {
        saved[name] = CATALOG_COVERAGE[name];
        CATALOG_COVERAGE[name] = { state: 'generated' };
    }
    try {
        return await fn();
    } finally {
        for (const name of names) CATALOG_COVERAGE[name] = saved[name];
    }
}

function journalRows(dbPath: string) {
    const db = openLedger(dbPath);
    try {
        migrate(db);
        return listCommands(db, { limit: 100 });
    } finally {
        db.close();
    }
}

/**
 * Pairs whose effects differ ON PURPOSE: the action is only one branch of the hand-written tool,
 * and that branch never builds the presenter session (no EÜR aggregate, no document list).
 */
const EFFECTS_EXCEPTIONS: Record<string, string> = {
    set_project_assignment: 'entscheideProjekt writes the ledger only — the session-building branch is assign_project.',
    unassign_project:
        'nimmProjektEntscheidungZurueck writes the ledger only — the session-building branch is assign_project.',
};

/** Every action with a hand-written counterpart: [action, tool]. */
function pairs(): [string, string][] {
    const out: [string, string][] = [];
    for (const action of listCatalogActions()) {
        const tool = handCounterpartOf(action.name);
        if (tool) out.push([action.name, tool]);
    }
    return out;
}

export default async () => {
    await describe('action guards (counterparts of the hand-written tools)', async () => {
        // ── The pairs ───────────────────────────────────────────────────────────────────────────

        await it('has the tax guard on the counterpart of every tax-only tool', async () => {
            for (const [action, tool] of pairs()) {
                expect([action, CATALOG[action].requiresCapability]).toStrictEqual([action, TAX_ONLY_TOOLS[tool]]);
                expect([action, CATALOG[action].defaultEntityKind]).toStrictEqual([
                    action,
                    tool === 'elster_zve' ? 'privat' : undefined,
                ]);
            }
        });

        await it('has the row-hash precondition on the counterpart of every guarded write', async () => {
            for (const [action, tool] of pairs()) {
                // No hand-written tool carries a precondition any more, so no counterpart may either.
                expect([action, tool, CATALOG[action].precondition]).toStrictEqual([action, tool, undefined]);
            }
        });

        await it('has the approval gate on the counterpart of every approval tool, person-only on a withheld one', async () => {
            const counterparts = new Map(pairs().map(([action, tool]) => [tool, action]));
            for (const tool of APPROVAL_TOOLS) {
                // `request_submission` has no catalog action yet (PR 7 decides how it is exposed).
                if (tool === 'request_submission') continue;
                const action = counterparts.get(tool);
                expect([tool, action === undefined]).toStrictEqual([tool, false]);
                expect([tool, CATALOG[action!].approval]).toStrictEqual([tool, true]);
                expect([tool, (CATALOG[action!].approvalReason?.length ?? 0) > 0]).toStrictEqual([tool, true]);
            }
            for (const tool of WITHHELD_TOOLS) {
                const action = counterparts.get(tool);
                expect([tool, CATALOG[action!]?.personOnly]).toStrictEqual([tool, true]);
            }
        });

        await it('has the self-queueing flag on the counterpart of every self-queueing tool', async () => {
            const counterparts = new Map(pairs().map(([action, tool]) => [tool, action]));
            for (const tool of SELF_QUEUEING_TOOLS) {
                const action = counterparts.get(tool);
                if (!action) continue; // `request_submission`: no action yet.
                expect([tool, CATALOG[action].selfQueueing]).toStrictEqual([tool, true]);
            }
            // The one generated self-queueing tool says it on the action, not in a name list.
            expect(CATALOG['request_bank_fetch'].selfQueueing).toBe(true);
            expect((SELF_QUEUEING_TOOLS as readonly string[]).includes('request_bank_fetch')).toBe(false);
        });

        await it('flags the approval itself on every action that is a twin by name', async () => {
            // `twinsOf` finds the twins by the NAME of a hand-written tool. Once that tool is gone the
            // name finds nothing, so the action must carry the gate (or be person-only) on its own.
            let twins = 0;
            for (const action of listCatalogActions()) {
                if (twinsOf(action.name).length === 0) continue;
                twins += 1;
                expect([action.name, action.approval === true || action.personOnly === true]).toStrictEqual([
                    action.name,
                    true,
                ]);
            }
            expect(twins).toBeGreaterThan(0);
        });

        await it('gives the counterpart of every hand-written write the same effects', async () => {
            const wrong: string[] = [];
            for (const [action, tool] of pairs()) {
                const hand = TOOL_EFFECTS[tool];
                if (!hand || EFFECTS_EXCEPTIONS[action]) continue;
                if (CATALOG[action].effects !== hand)
                    wrong.push(`${action}:${CATALOG[action].effects}!=${tool}:${hand}`);
            }
            expect(wrong).toStrictEqual([]);
        });

        await it('puts the counterpart in the group of the hand-written tool', async () => {
            // The group switch must move the same tools before and after the tool is deleted.
            const groupOf: Record<string, string> = {};
            for (const group of MCP_GROUPS) {
                const { server } = stubServer();
                const names: string[] = [];
                const orig = server.registerTool;
                server.registerTool = ((name: string, ...rest: unknown[]) => {
                    names.push(name);
                    return (orig as (...a: unknown[]) => unknown)(name, ...rest);
                }) as typeof server.registerTool;
                GROUP_REGISTRARS[group](server, { config: DEFAULT_SYNC_CONFIG } as unknown as AppContext);
                for (const name of names) groupOf[name] = group;
            }
            const wrong: string[] = [];
            for (const [action, tool] of pairs()) {
                if (!groupOf[tool]) continue;
                if (CATALOG[action].group !== groupOf[tool])
                    wrong.push(`${action}:${CATALOG[action].group}!=${tool}:${groupOf[tool]}`);
            }
            expect(wrong).toStrictEqual([]);
        });

        // ── The guards on a GENERATED tool ──────────────────────────────────────────────────────

        let dir = '';
        let dbPath = '';
        let manifestDir = '';
        let previousWorkspace: string | undefined;
        let previousAssistant: string | undefined;
        let previousAutonomy: string | undefined;

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'action-guards-'));
            dbPath = join(dir, 'ledger.db');
            resetDeviceIdCache();
            clearActions();
            clearCatalogToolTiers();
            const made = writeManifestFixture({
                entities: [
                    { id: 'gbr', name: 'Muster GbR', kind: 'gbr' },
                    { id: 'frei', name: 'Ohne Steuermodul', kind: 'einzelunternehmen', taxModule: 'none' },
                    { id: 'privat', name: 'Privat', kind: 'privat', taxModule: 'none' },
                ],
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

        await it('refuses a generated tax tool for an entity without the capability', async () => {
            await asGenerated(['record_filing', 'record_zve'], async () => {
                const { server, handlers } = stubServer();
                guardTaxOnlyTools(server);
                routeWritesThroughCommands(server, { dbPath, device: 'device-test', origin: 'mcp' });
                registerAllCatalogTools(server);

                // `entityId` names an entity whose tax module is off.
                const refused = (await handlers.record_filing({
                    entityId: 'frei',
                    kind: 'ustva',
                    period: '2025-01',
                })) as ToolResult;
                expect(refused.isError).toBe(true);
                // The entity with the module (the business default) is let through.
                const allowed = (await handlers.record_filing({
                    entityId: 'gbr',
                    kind: 'ustva',
                    period: '2025-01',
                })) as ToolResult;
                expect(allowed.isError === true).toBe(false);
                // Only the allowed call reached the journal.
                expect(journalRows(dbPath).length).toBe(1);

                // The zvE falls back to the PRIVAT entity, whose module is off — not to the business.
                const zve = (await handlers.record_zve({ jahr: 2025, betrag: 1000 })) as ToolResult;
                expect(zve.isError).toBe(true);
                expect(journalRows(dbPath).length).toBe(1);
            });
        });

        await it('rejects a stale expectedRowHash on a generated tool and writes nothing', async () => {
            await asGenerated(['remove_contact'], async () => {
                const db = openLedger(dbPath);
                let current = '';
                try {
                    migrate(db);
                    upsertContact(
                        db,
                        { id: 'c1', entityId: 'gbr', kind: 'company', name: 'Muster GmbH' },
                        '2026-12-10T10:00:00.000Z',
                    );
                    current = rowHash(db, 'contacts', 'c1') ?? '';
                } finally {
                    db.close();
                }
                const { server, handlers, configs } = stubServer();
                routeWritesThroughCommands(server, { dbPath, device: 'device-test', origin: 'mcp' });
                registerAllCatalogTools(server);

                // The tool's input gained the field, in the catalog's spelling.
                expect(Object.keys(configs.remove_contact.inputSchema ?? {}).includes('expectedRowHash')).toBe(true);

                const stale = (await handlers.remove_contact({
                    entityId: 'gbr',
                    id: 'c1',
                    expectedRowHash: 'ein-veralteter-hash',
                })) as ToolResult;
                expect(stale.isError).toBe(true);
                expect(stale.content[0].text.includes(current)).toBe(true);
                const still = openLedger(dbPath);
                try {
                    expect(rowHash(still, 'contacts', 'c1')).toBe(current);
                } finally {
                    still.close();
                }

                // With the current hash the write goes through.
                const fresh = (await handlers.remove_contact({
                    entityId: 'gbr',
                    id: 'c1',
                    expectedRowHash: current,
                })) as ToolResult;
                expect(fresh.isError === true).toBe(false);
                const gone = openLedger(dbPath);
                try {
                    expect(rowHash(gone, 'contacts', 'c1')).toBe(null);
                } finally {
                    gone.close();
                }
            });
        });

        await it('queues an approval-flagged action under the autonomous level', async () => {
            await asGenerated(['lock_period'], async () => {
                expect(CATALOG['lock_period'].approval).toBe(true);
                const { server, handlers } = stubServer();
                routeWritesThroughApprovals(server, { session: 'ses_t', autonomy: 'autonomous' });
                routeWritesThroughCommands(server, { dbPath, device: 'device-test', origin: 'mcp' });
                registerAllCatalogTools(server);

                expect(needsApproval('lock_period', 'autonomous')).toBe(true);
                const result = (await handlers.lock_period({ entityId: 'gbr', year: 2025 })) as ToolResult;
                expect((JSON.parse(result.content[0].text) as { status?: string }).status).toBe('approval_pending');
                // A queued call is not a command: nothing is journalled, nothing is locked.
                expect(journalRows(dbPath).length).toBe(0);
            });
            // The gate of a hand-written tool's counterpart does not depend on the tool's name.
            expect(CATALOG['cancel_outgoing_invoice'].approval).toBe(true);
        });

        await it('queues the finalizing of a Qonto invoice instead of issuing it', async () => {
            // A finalized invoice has its number and is legally issued: the person decides.
            expect(CATALOG['finalize_qonto_invoice'].approval).toBe(true);
            const { server, handlers } = stubServer();
            routeWritesThroughApprovals(server, { session: 'ses_t', autonomy: 'autonomous' });
            routeWritesThroughCommands(server, { dbPath, device: 'device-test', origin: 'mcp' });
            registerAllCatalogTools(server);

            expect(needsApproval('finalize_qonto_invoice', 'autonomous')).toBe(true);
            const result = (await handlers.finalize_qonto_invoice({ invoiceId: 'inv_1', confirm: true })) as ToolResult;
            expect((JSON.parse(result.content[0].text) as { status?: string }).status).toBe('approval_pending');
            // Queued, not run: no call to Qonto, nothing journalled.
            expect(journalRows(dbPath).length).toBe(0);
        });

        await it('runs the approval-flagged actions directly under the full level, journalled', async () => {
            await asGenerated(['lock_period'], async () => {
                const { server, handlers } = stubServer();
                const router = routeWritesThroughApprovals(server, { session: 'ses_t', autonomy: 'full' });
                routeWritesThroughCommands(server, { dbPath, device: 'device-test', origin: 'mcp' });
                registerAllCatalogTools(server);

                for (const name of [
                    'lock_period',
                    'finalize_outgoing_invoice',
                    'cancel_outgoing_invoice',
                    'finalize_qonto_invoice',
                    'send_qonto_invoice',
                    'merge_duplicate_invoices',
                    'send_recurring_invoice_email',
                ]) {
                    expect([name, CATALOG[name].approval, needsApproval(name, 'full')]).toStrictEqual([
                        name,
                        true,
                        false,
                    ]);
                    expect([name, needsApproval(name, 'autonomous')]).toStrictEqual([name, true]);
                }
                expect(router.has('lock_period')).toBe(false);
                const result = (await handlers.lock_period({ entityId: 'gbr', year: 2025 })) as ToolResult;
                const status = (JSON.parse(result.content[0].text) as { status?: string }).status;
                expect(status === 'approval_pending').toBe(false);
                // Not queued: the call reached the command layer and left its journal row.
                expect(journalRows(dbPath).length).toBe(1);
            });
        });

        await it('keeps a self-queueing action queueing under the full level', async () => {
            const { server, handlers } = stubServer();
            const router = routeWritesThroughApprovals(server, { session: 'ses_t', autonomy: 'full' });
            routeWritesThroughCommands(server, { dbPath, device: 'device-test', origin: 'mcp' });
            registerAllCatalogTools(server);

            expect(handlers.request_bank_fetch === undefined).toBe(false);
            expect(CATALOG['request_bank_fetch'].selfQueueing).toBe(true);
            // The generic queue leaves it alone at every level; the action queues the `bank` request itself.
            expect(router.has('request_bank_fetch')).toBe(false);
            for (const level of ['autonomous', 'confirm-writes', 'read-only', 'full'] as const) {
                expect([level, needsApproval('request_bank_fetch', level)]).toStrictEqual([level, false]);
            }
        });

        await it('never offers a person-only action, and with it the autonomy setting, under the full level', async () => {
            const { server, handlers } = stubServer();
            routeWritesThroughApprovals(server, { session: 'ses_t', autonomy: 'full' });
            routeWritesThroughCommands(server, { dbPath, device: 'device-test', origin: 'mcp' });
            registerAllCatalogTools(server);

            expect(CATALOG['save_app_settings'].personOnly).toBe(true);
            expect(CATALOG_COVERAGE['save_app_settings'].state).toBe('exempt');
            // No tool writes the autonomy level, not even when everything else is exposed.
            for (const action of listCatalogActions()) {
                if (action.personOnly !== true) continue;
                expect([action.name, handlers[action.name] === undefined]).toStrictEqual([action.name, true]);
            }
            expect(handlers['save_app_settings'] === undefined).toBe(true);
            expect(handlers['submit_filing'] === undefined).toBe(true);
            expect(handlers['sign_off_filing'] === undefined).toBe(true);
        });

        await it('does not wrap a self-queueing action in the generic queue', async () => {
            const { server, handlers } = stubServer();
            const router = routeWritesThroughApprovals(server, { session: 'ses_t', autonomy: 'confirm-writes' });
            routeWritesThroughCommands(server, { dbPath, device: 'device-test', origin: 'mcp' });
            registerAllCatalogTools(server);

            expect(handlers.request_bank_fetch === undefined).toBe(false);
            // The router wrapped an ordinary write …
            expect(router.has('add_time_entry')).toBe(true);
            // … and left the self-queueing one alone.
            expect(router.has('request_bank_fetch')).toBe(false);
            expect(needsApproval('request_bank_fetch', 'confirm-writes')).toBe(false);
        });

        await it('reflects destructive and idempotent in the annotations of a generated tool', async () => {
            await asGenerated(['remove_contact', 'record_filing'], async () => {
                const { server, configs } = stubServer();
                registerAllCatalogTools(server);

                expect(configs.remove_contact.annotations?.destructiveHint).toBe(true);
                expect(configs.remove_contact.annotations?.idempotentHint).toBe(true);
                expect(configs.record_filing.annotations?.destructiveHint).toBe(false);
                expect(configs.record_filing.annotations?.idempotentHint).toBe(true);
                // An action that says nothing promises nothing.
                expect(configs.add_time_entry.annotations?.destructiveHint).toBe(false);
                expect(configs.add_time_entry.annotations?.idempotentHint).toBe(false);
            });
        });
    });
};
