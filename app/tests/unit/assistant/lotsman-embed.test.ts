/**
 * The promises `lotsman-embed.ts` makes, each as a test that would fail without it.
 *
 * The interesting one is the first: "no AI" has to mean no process, and the only way to check that
 * without a display is to check that the caller is handed NOTHING to build from. A test that
 * asserted on a window would need GTK and would still not prove the absence of a spawn.
 */

import { describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    denyFreeHostedModels,
    hostConfirmed,
    isFreeModel,
    lotsmanPathsUnder,
    type AgentCommand,
    type AgentDetection,
    type AgentSetupOptions,
    type McpServer,
    type NewSessionMemory,
    type NewSessionMemoryStore,
    type ToolRef,
} from '@lotsman/core';

import {
    assistantGateAnswer,
    assistantJobLimits,
    ensureLotsmanDataRoot,
    launchIsAssistant,
    launchIsReadOnly,
    lotsmanHostTools,
    lotsmanEmbedPlan,
    lotsmanMcpLaunch,
    LOTSMAN_MODEL_POLICY,
    resolveLotsmanAgent,
    type LotsmanEmbedOptions,
} from '../../../src/core/actions/assistant/lotsman-embed.ts';
import { asksInChat, needsApproval } from '../../../src/core/actions/assistant/autonomy.ts';
import {
    assistantConversationPaths,
    LOTSMAN_DATA_DIR_NAME,
    lotsmanDataRoot,
} from '../../../src/core/actions/assistant/data-dir.ts';
import {
    ACP_SESSION_ENV,
    ASSISTANT_ASKS_ENV,
    ASSISTANT_AUTONOMY_ENV,
    ASSISTANT_ENV,
    assistantSessionId,
    isAssistantServer,
    submitFilingRefusal,
} from '../../../src/core/actions/assistant/change-log.ts';
import {
    hostConfirmedTools,
    isSelfQueueing,
    unaskedTools,
    writeTierOf,
} from '../../../src/core/actions/assistant/write-tiers.ts';
import { AI_ENGINE_ENV, resolveAiEngine } from '../../../src/core/config/ai-engine.ts';
import type { AppContext } from '../../../src/core/context.ts';
import { describeMcpTools } from '../../../src/frontends/mcp/server.ts';
import { generatedActions } from '../../../src/frontends/mcp/catalog-tools.ts';
import {
    registerAllCatalogTools,
    registerCatalogToolTiersForAllGroups,
    registerWithheldCatalogTools,
    withheldToolNames,
} from '../../../src/frontends/mcp/catalog-registry.ts';
import type { McpServer as SdkMcpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { MCP_SERVER_NAME } from '../../../src/core/config/mcp-server-name.ts';
import { resolveMcpLaunch, type McpInstallation } from '../../../src/core/actions/mcp-clients.ts';
import { MCP_READONLY_ENV, readOnlyRequested, restrictMcpToReadOnly } from '../../../src/core/config/mcp-readonly.ts';
import {
    ASSISTANT_AUTONOMY_LEVELS,
    defaultAppSettings,
    type AssistantAutonomy,
} from '../../../src/core/config/schema/app-settings.ts';
import { DEFAULT_SYNC_CONFIG } from '../../../src/core/config/schema/paperless.ts';
import { UserSettingsSchema, type UserSettings } from '../../../src/core/config/user-settings.ts';

// The never-offered names come from the actions' own flags; the desktop registers them before it
// builds the pane, and so does the test.
registerWithheldCatalogTools();
const WITHHELD_TOOLS = withheldToolNames();

/** The writes the pane's gate asks about: every generated write that is not withheld. */
const tieredWrites = (): string[] => {
    registerCatalogToolTiersForAllGroups();
    return generatedActions().filter((name) => writeTierOf(name) !== null);
};

const APP_DATA = '/home/someone/.local/share/steuererklaerung';

const settings = (patch: Partial<UserSettings> = {}): UserSettings => ({
    ...UserSettingsSchema.parse({}),
    ...patch,
});

const installation: McpInstallation = {
    bundlePath: '/opt/steuererklaerung/steuer.gjs.mjs',
    installedBinary: '/usr/bin/steuer',
    manifestPath: '/home/someone/.config/steuererklaerung/steuererklaerung.json',
    demo: true,
};

/**
 * The env pairs off an `McpServer`, read back the way the agent would.
 *
 * `McpServer` is a union whose members all carry ACP's `[key: string]: unknown`, so `env` is
 * `unknown` on every branch and `'env' in server` narrows nothing — the type says "an opaque object
 * lotsman forwards", which is exactly what it is. So read it as data instead of casting it.
 */
const envPairs = (server: McpServer | undefined): { name: string; value: string }[] => {
    const raw = server?.env;
    if (!Array.isArray(raw)) return [];
    return raw.filter(
        (entry): entry is { name: string; value: string } =>
            typeof entry === 'object' && entry !== null && typeof (entry as { name?: unknown }).name === 'string',
    );
};

/** A plan built with everything said yes — the baseline the other cases differ from. */
const plan = (patch: Partial<LotsmanEmbedOptions> = {}) =>
    lotsmanEmbedPlan({
        installation,
        settings: settings({ aiEngine: 'lotsman' }),
        env: {},
        appDataDir: APP_DATA,
        assistantEnabled: true,
        ...patch,
    });

export default async () => {
    await describe('lotsmanEmbedPlan — nothing to build from means nothing is started', async () => {
        await it('returns null with the AI switch off, whatever the engine says', async () => {
            expect(plan({ assistantEnabled: false })).toBe(null);
            expect(
                lotsmanEmbedPlan({
                    installation,
                    settings: settings({ aiAssistant: false, aiEngine: 'lotsman' }),
                    env: {},
                    appDataDir: APP_DATA,
                }),
            ).toBe(null);
        });

        await it('returns null for somebody who was never asked', async () => {
            expect(lotsmanEmbedPlan({ installation, settings: settings(), env: {}, appDataDir: APP_DATA })).toBe(null);
        });

        await it('returns null for the old engine, and a plan for everybody who chose none', async () => {
            expect(plan({ settings: settings({ aiEngine: 'builtin' }) })).toBe(null);
            expect(plan({ settings: settings() })).not.toBe(null);
        });

        await it('ignores the engine env hook unless it names an engine', async () => {
            const old = settings({ aiEngine: 'builtin' });
            expect(plan({ settings: old, env: { [AI_ENGINE_ENV]: 'lotsman' } })).not.toBe(null);
            // A typo falls back to the setting.
            expect(plan({ settings: old, env: { [AI_ENGINE_ENV]: 'lotze' } })).toBe(null);
        });
    });

    await describe('lotsmanEmbedPlan — the agent writes under the app, not beside it', async () => {
        await it('puts every lotsman path under the app data directory', async () => {
            const built = plan();
            expect(built).not.toBe(null);
            if (!built) return;
            expect(built.dataRoot).toBe(join(APP_DATA, LOTSMAN_DATA_DIR_NAME));
        });

        await it('never is the personal lotsman directory, and names the files a backup takes', async () => {
            const root = lotsmanDataRoot(APP_DATA);
            expect(root).toBe(`${APP_DATA}/${LOTSMAN_DATA_DIR_NAME}`);
            expect(root.includes('/.local/share/lotsman')).toBe(false);
            expect(assistantConversationPaths(root).file).toBe(lotsmanPathsUnder(root).sessionsFile);
        });

        await it('creates the data root 0700 even when it already exists wider', async () => {
            const parent = mkdtempSync(join(tmpdir(), 'steuer-lotsman-'));
            try {
                const root = ensureLotsmanDataRoot(lotsmanDataRoot(parent));
                expect(statSync(root).mode & 0o777).toBe(0o700);
                // Idempotent, and a second call re-asserts the mode rather than trusting the umask.
                expect(statSync(ensureLotsmanDataRoot(root)).mode & 0o777).toBe(0o700);
            } finally {
                rmSync(parent, { recursive: true, force: true });
            }
        });
    });

    await describe('lotsmanEmbedPlan — one server, marked as the assistant’s', async () => {
        await it('hands the agent this app’s MCP server and no other', async () => {
            const built = plan();
            if (!built) return;
            expect(built.mcpServers.length).toBe(1);
            expect(built.mcpServers[0]?.name).toBe(MCP_SERVER_NAME);
            expect(built.mcpServers[0]?.command).toBe(installation.installedBinary);
            expect(JSON.stringify(built.mcpServers[0]?.args)).toBe('["mcp"]');
        });

        await it('carries the assistant marker and NOT the read-only one', async () => {
            const built = plan();
            if (!built) return;
            const env = envPairs(built.mcpServers[0]);
            expect(env.some((e) => e.name === ASSISTANT_ENV && e.value === '1')).toBe(true);
            expect(env.some((e) => e.name === MCP_READONLY_ENV)).toBe(false);
            const launch = lotsmanMcpLaunch(installation);
            expect(launchIsAssistant(launch)).toBe(true);
            expect(launchIsReadOnly(launch)).toBe(false);
        });

        await it('hands the autonomy level to the child, defaulting to autonomous', async () => {
            expect(lotsmanMcpLaunch(installation).env[ASSISTANT_AUTONOMY_ENV]).toBe('autonomous');
            expect(lotsmanMcpLaunch(installation, 'confirm-writes').env[ASSISTANT_AUTONOMY_ENV]).toBe('confirm-writes');
            const built = plan({ autonomy: 'read-only' });
            if (!built) return;
            const env = envPairs(built.mcpServers[0]);
            expect(env.some((e) => e.name === ASSISTANT_AUTONOMY_ENV && e.value === 'read-only')).toBe(true);
        });

        await it('starts the server directly in a Flatpak too: it is inside the sandbox already', async () => {
            const launch = lotsmanMcpLaunch({ ...installation, flatpakId: 'eu.jumplink.Steuererklaerung' });
            expect(launch.command).not.toBe('flatpak');
            expect(launch.env[ASSISTANT_ENV]).toBe('1');
        });

        await it('tells the server that the chat asks, and only the assistant’s server believes it', async () => {
            expect(asksInChat(lotsmanMcpLaunch(installation).env)).toBe(true);
            expect(asksInChat({ [ASSISTANT_ASKS_ENV]: '1' })).toBe(false);
            expect(asksInChat({ [ASSISTANT_ENV]: '1' })).toBe(false);
        });

        await it('leaves what an externally configured client is handed untouched', async () => {
            const external = resolveMcpLaunch(installation);
            expect(MCP_READONLY_ENV in external.env).toBe(false);
            expect(ASSISTANT_ENV in external.env).toBe(false);
            expect(launchIsReadOnly(external)).toBe(false);
            expect(launchIsAssistant(external)).toBe(false);
        });
    });

    await describe('lotsmanEmbedPlan — host tools: withheld tools are the app’s to confirm', async () => {
        await it('lists every withheld tool under its MCP name, and no other', async () => {
            const built = plan();
            if (!built) return;
            const names = (built.hostTools.hostConfirmed ?? []).map((match) => match.name);
            for (const tool of WITHHELD_TOOLS) expect(names.includes(`${MCP_SERVER_NAME}.${tool}`)).toBe(true);
            for (const tool of ['lock_period', 'request_submission', 'revoke_signoff', 'save_contact']) {
                expect(names.includes(`${MCP_SERVER_NAME}.${tool}`)).toBe(false);
            }
            expect(names.length).toBe(WITHHELD_TOOLS.length);
        });

        await it('keeps an always-allow in the session', async () => {
            expect(plan()?.hostTools.alwaysAllow).toBe('session');
            expect(lotsmanHostTools().alwaysAllow).toBe('session');
        });

        await it('the pane hands the plan’s policy and a confirmation to the chat', async () => {
            const panel = readFileSync(join(process.cwd(), 'src/frontends/desktop/lotsman-panel.ts'), 'utf-8');
            expect(panel.includes('hostTools: plan.hostTools')).toBe(true);
            expect(panel.includes('confirmTool:')).toBe(true);
        });
    });

    await describe('the server side of the assistant — session and the PIN', async () => {
        await it('an explicit ACP session wins over the marker', async () => {
            expect(assistantSessionId({ [ACP_SESSION_ENV]: ' ses_1 ', [ASSISTANT_ENV]: '1' })).toBe('ses_1');
            expect(assistantSessionId({ [ACP_SESSION_ENV]: 'ses_1' })).toBe('ses_1');
        });

        await it('the marker yields one generated id, stable within the process', async () => {
            const first = assistantSessionId({ [ASSISTANT_ENV]: '1' });
            expect(typeof first).toBe('string');
            expect((first ?? '').length > 0).toBe(true);
            expect(assistantSessionId({ [ASSISTANT_ENV]: '1' })).toBe(first);
        });

        await it('neither set means no session and no guard', async () => {
            expect(assistantSessionId({})).toBe(null);
            expect(assistantSessionId({ [ASSISTANT_ENV]: '0' })).toBe(null);
            expect(assistantSessionId({ [ACP_SESSION_ENV]: '  ' })).toBe(null);
            expect(isAssistantServer({})).toBe(false);
        });

        await it('submit_filing refuses under the marker, before the PIN is used', async () => {
            const refusal = submitFilingRefusal({ [ASSISTANT_ENV]: '1' });
            expect(typeof refusal).toBe('string');
            expect((refusal ?? '').includes('PIN')).toBe(true);
            expect(submitFilingRefusal({})).toBe(null);
            // The tool is not registered at all (a person-only action): the PIN is never reachable.
            expect(writeTierOf('submit_filing')).toBe('withheld');
        });

        await it('withholds submit_filing from the pane, so no agent ever sees a PIN field', async () => {
            expect(WITHHELD_TOOLS.includes('submit_filing')).toBe(true);
            expect(WITHHELD_TOOLS.includes('sign_off_filing')).toBe(true);
            // The server never registers a person-only action: it is no tool of the pane at all.
            const registered: string[] = [];
            const server = {
                registerTool: (name: string) => {
                    registered.push(name);
                    return undefined;
                },
            } as unknown as SdkMcpServer;
            registerAllCatalogTools(server);
            expect(registered.length > 0).toBe(true);
            for (const name of WITHHELD_TOOLS) expect([name, registered.includes(name)]).toStrictEqual([name, false]);
        });
    });

    await describe('free hosted models — not in the pane, not in unattended jobs', async () => {
        await it('keeps lotsman’s rule unmodified for background jobs', async () => {
            // Not a copy of the rule that could drift from it.
            expect(LOTSMAN_MODEL_POLICY).toBe(denyFreeHostedModels);
        });

        await it('denies what lotsman recognises as free, an empty id too, and allows a paid id', async () => {
            for (const id of ['opencode/big-pickle', 'opencode/fledge-alpha-free', 'x/any-free']) {
                expect(isFreeModel(id)).toBe(true);
                expect(LOTSMAN_MODEL_POLICY(id)).toBe('deny');
            }
            expect(LOTSMAN_MODEL_POLICY('')).toBe('deny');
            expect(LOTSMAN_MODEL_POLICY('   ')).toBe('deny');
            // The documented gap, asserted rather than left implied: an unrecognised id is allowed.
            expect(LOTSMAN_MODEL_POLICY('anthropic/claude-opus-5')).toBe('allow');
        });

        /**
         * The panel needs GTK and cannot be built headless (Sandbox Exit 144), so the source is checked. In
         * the pane the limits themselves rule free models out (lotsman's ADR 0062, point 15); the job says it
         * once more, since nobody is there to read anything.
         */
        await it('the pane keeps every agent to the limits, and the unattended job has the rule as well', async () => {
            const panel = readFileSync(join(process.cwd(), 'src/frontends/desktop/lotsman-panel.ts'), 'utf-8');
            expect(panel.includes('limits: plan.limits')).toBe(true);
            expect(panel.includes("limits: 'none'")).toBe(false);
            const job = readFileSync(join(process.cwd(), 'src/core/clients/llm/opencode-provider.ts'), 'utf-8');
            expect(job.includes('modelPolicy: embed.LOTSMAN_MODEL_POLICY')).toBe(true);
        });
    });

    await describe('unaskedTools — one question for one change, never two and never none', async () => {
        const runsInChat = (level: AssistantAutonomy): ((tool: string) => boolean) => {
            const names = new Set(unaskedTools(level).map((match) => match.name));
            return (tool) => names.has(`${MCP_SERVER_NAME}.${tool}`);
        };

        await it('asks nothing about a read at every level', async () => {
            for (const level of ASSISTANT_AUTONOMY_LEVELS)
                expect(unaskedTools(level)[0]).toStrictEqual({ kind: 'read' });
            expect(unaskedTools('read-only').length).toBe(1);
        });

        await it('asks exactly once about each write under "Ask before every change"', async () => {
            const unasked = runsInChat('confirm-writes');
            for (const tool of tieredWrites()) {
                const inChat = !unasked(tool);
                // A self-queueing tool only files a request, which the person then decides on.
                const byServer = needsApproval(tool, 'confirm-writes', true) || isSelfQueueing(tool);
                expect([tool, inChat !== byServer]).toStrictEqual([tool, true]);
            }
        });

        await it('leaves the big steps to the server at the default level, and asks about nothing else', async () => {
            const unasked = runsInChat('autonomous');
            for (const tool of tieredWrites()) expect([tool, unasked(tool)]).toStrictEqual([tool, true]);
            expect(needsApproval('lock_period', 'autonomous', true)).toBe(true);
            expect(needsApproval('save_contact', 'autonomous', true)).toBe(false);
        });

        await it('keeps the server’s queue for a server nobody asks in front of', async () => {
            for (const tool of tieredWrites().filter((name) => !isSelfQueueing(name)))
                expect([tool, needsApproval(tool, 'confirm-writes')]).toStrictEqual([tool, true]);
        });

        await it('never names a withheld tool, so a forgotten one costs a question', async () => {
            tieredWrites();
            for (const level of ASSISTANT_AUTONOMY_LEVELS) {
                const unasked = runsInChat(level);
                for (const tool of [...WITHHELD_TOOLS, 'unknown_tool']) expect(unasked(tool)).toBe(false);
            }
        });
    });

    await describe('assistantGateAnswer — a restriction, never an approval', async () => {
        await it('declines the destructive kinds without asking anyone', async () => {
            for (const kind of ['delete', 'move', 'edit', 'write', 'execute']) {
                expect(assistantGateAnswer({ tool: 'whatever', kind })).toBe('decline');
            }
            // The kind arrives from the agent, so neither case nor padding may decide this.
            expect(assistantGateAnswer({ tool: 'bash', kind: ' Execute ' })).toBe('decline');
        });

        await it('asks the person about reading and about fetching a URL', async () => {
            expect(assistantGateAnswer({ tool: 'read', kind: 'read' })).toBe('ask');
            expect(assistantGateAnswer({ tool: 'webfetch', kind: 'fetch' })).toBe('ask');
            // An unknown kind is a question, not an approval — there is no value that approves.
            expect(assistantGateAnswer({ tool: 'something-new', kind: 'other' })).toBe('ask');
        });
    });

    await describe('assistantGateAnswer — tiers decide this app’s own write tools, not the ACP kind', async () => {
        // Registration only reads `ctx.config`, and the handlers are never invoked.
        const writeTools = describeMcpTools({ config: DEFAULT_SYNC_CONFIG } as unknown as AppContext)
            .flatMap((group) => group.tools)
            .filter((tool) => !tool.readOnly)
            .map((tool) => tool.name);

        await it('finds the write tools by the same registration code the server runs', async () => {
            // `describeMcpTools` swallows a group that throws while registering; a context too bare
            // for `crossSystem` would silently drop its tools, so both ends are checked.
            expect(writeTools.includes('request_submission')).toBe(true);
            expect(writeTools.includes('push_document_to_qonto')).toBe(true);
        });

        await it('puts every write tool in exactly one tier, and nothing else in either', async () => {
            // The GENERATED catalog tools are write tools too, and their tier is derived from the
            // catalog rather than written down here: `describeMcpTools` registers them, and the
            // registration hands their names and their facts to the core. So the tiered list is
            // the hand-written tiers plus the generated names.
            //
            // A generated READ is not a write tool (ADR 0006 step 2b): its tool carries
            // `readOnlyHint: true`, so `describeMcpTools` calls it read-only and it belongs to no
            // tier — a tier would say "this is a write" and under `confirm-writes` that would put
            // a plain question to the person.
            const generatedWrites = generatedActions().filter((name) => writeTierOf(name) !== null);
            // A withheld tool is never registered, so it is no write tool of the server.
            const tiered = generatedWrites;
            expect(new Set(tiered).size).toBe(tiered.length);
            for (const name of writeTools) expect(writeTierOf(name) === null).toBe(false);
            expect([...writeTools].sort().join(',')).toBe([...tiered].sort().join(','));
        });

        await it('names the approval and withheld tiers as ADR 0008 does, and no read tool is classified', async () => {
            expect(WITHHELD_TOOLS.includes('sign_off_filing') && WITHHELD_TOOLS.includes('submit_filing')).toBe(true);
            for (const name of [
                'remove_filing',
                'remove_contact',
                'delete_outgoing_invoice_draft',
                'detach_filing_document',
                'revoke_signoff',
            ]) {
                expect(writeTierOf(name)).toBe('autonomous');
            }
            expect(writeTierOf('lock_period')).toBe('approval');
            expect(writeTierOf('list_paperless_tags')).toBe(null);
        });

        await it('routes withheld tools to the app and declines them at the gate', async () => {
            const policy = { hostConfirmed: hostConfirmedTools() };
            const refFor = (tool: string): ToolRef => ({
                title: tool,
                kind: 'edit',
                names: [tool, `${MCP_SERVER_NAME}.${tool}`],
            });
            for (const tool of WITHHELD_TOOLS) {
                expect(hostConfirmed(policy, refFor(tool))).toBe(true);
                for (const name of [tool, `${MCP_SERVER_NAME}.${tool}`, `${MCP_SERVER_NAME}_${tool}`.toUpperCase()]) {
                    for (const kind of ['edit', 'other', 'read']) {
                        expect(assistantGateAnswer({ tool: name, kind })).toBe('decline');
                    }
                }
            }
            for (const tool of tieredWrites()) {
                expect(hostConfirmed(policy, refFor(tool))).toBe(false);
            }
        });

        await it('asks about every autonomous and approval tool, whatever kind the agent reports', async () => {
            for (const tool of tieredWrites()) {
                for (const kind of ['edit', 'write', 'execute', 'other']) {
                    expect(assistantGateAnswer({ tool, kind })).toBe('ask');
                    expect(assistantGateAnswer({ tool: `${MCP_SERVER_NAME}_${tool}`, kind })).toBe('ask');
                }
            }
        });

        await it('answers only ask or decline, for every tool and kind', async () => {
            const tools = [...tieredWrites(), ...WITHHELD_TOOLS, 'bash', 'read', '', 'unknown-tool'];
            for (const tool of tools) {
                for (const kind of ['read', 'edit', 'delete', 'move', 'write', 'execute', 'fetch', 'other', '']) {
                    const answer: string = assistantGateAnswer({ tool, kind });
                    expect(answer === 'ask' || answer === 'decline').toBe(true);
                }
            }
        });
    });

    await describe('restrictMcpToReadOnly — it can only take away', async () => {
        const base = defaultAppSettings().mcp;
        const writable = { ...base, allowWrite: true };

        await it('takes the write tools away when the environment asks', async () => {
            expect(restrictMcpToReadOnly(writable, { [MCP_READONLY_ENV]: '1' }).allowWrite).toBe(false);
        });

        await it('never grants a write the settings did not', async () => {
            const readOnly = { ...base, allowWrite: false };
            for (const value of ['1', 'true', '0', 'false', '', undefined]) {
                expect(restrictMcpToReadOnly(readOnly, { [MCP_READONLY_ENV]: value }).allowWrite).toBe(false);
            }
        });

        await it('leaves the settings alone when the variable is off', async () => {
            for (const value of [undefined, '', '0', 'false', ' FALSE ']) {
                expect(readOnlyRequested({ [MCP_READONLY_ENV]: value })).toBe(false);
                expect(restrictMcpToReadOnly(writable, { [MCP_READONLY_ENV]: value }).allowWrite).toBe(true);
            }
        });
    });

    await describe('resolveAiEngine', async () => {
        await it('is lotsman for everybody who chose none', async () => {
            expect(resolveAiEngine(settings(), {})).toBe('lotsman');
            expect(resolveAiEngine(settings({ aiEngine: 'builtin' }), {})).toBe('builtin');
        });

        await it('lets the env hook win over the setting, in either direction', async () => {
            expect(
                resolveAiEngine(settings({ aiEngine: 'builtin' }), {
                    [AI_ENGINE_ENV]: 'LOTSMAN',
                }),
            ).toBe('lotsman');
            expect(
                resolveAiEngine(settings({ aiEngine: 'lotsman' }), {
                    [AI_ENGINE_ENV]: 'builtin',
                }),
            ).toBe('builtin');
        });
    });

    await describe('resolveLotsmanAgent — a job runs on what the chat uses', async () => {
        const isolationFor = (id: string) => ({
            home: `/tmp/x/${id}/home`,
            config: `/tmp/x/${id}/config`,
            data: `/tmp/x/${id}/data`,
            state: `/tmp/x/${id}/state`,
            cache: `/tmp/x/${id}/cache`,
        });
        const host = (id: string, version: string): AgentDetection => ({
            id,
            source: 'host',
            path: `/usr/bin/${id}`,
            version,
        });
        const memoryOf = (memory: NewSessionMemory): NewSessionMemoryStore => ({ read: () => memory, write: () => {} });
        /** Two agents of the person's own, both new enough, and no program is started to learn that. */
        const here = (
            detections: AgentDetection[],
            memory: NewSessionMemory = { byAgent: {} },
            bundled = false,
        ): Partial<AgentSetupOptions> => ({
            accounts: () => undefined,
            memory: memoryOf(memory),
            gather: async () => ({ detections, isolationFor, bundledAvailable: () => bundled }),
            lookup: {
                version: async (command: AgentCommand) =>
                    detections.find(({ id }) => id === command.id)?.version ?? null,
                which: async (program: string) => `/usr/bin/${program}`,
                sandboxed: () => false,
            } as never,
        });
        const root = mkdtempSync(join(tmpdir(), 'steuer-agent-'));

        await it('is null when there is none', async () => {
            expect(await resolveLotsmanAgent(root, here([]))).toBe(null);
        });

        await it('takes the one the person has', async () => {
            const found = await resolveLotsmanAgent(root, here([host('opencode', '99.0.0')]));
            expect(found?.agent.command.id).toBe('opencode');
            expect(found?.agent.source).toBe('host');
            expect(found?.model).toBe(null);
        });

        await it('takes the shipped or downloaded one where the person has none', async () => {
            const shipped: AgentDetection = { ...host('opencode', '99.0.0'), source: 'bundled' };
            const found = await resolveLotsmanAgent(root, here([shipped], undefined, true));
            expect(found?.agent.source).toBe('bundled');
        });

        await it('takes the model the person picked for it in the chat', async () => {
            const memory = {
                agent: { id: 'opencode', source: 'host' },
                byAgent: { opencode: { model: 'some/model' } },
            } as unknown as NewSessionMemory;
            const found = await resolveLotsmanAgent(root, here([host('opencode', '99.0.0')], memory));
            expect(found?.model).toBe('some/model');
        });

        await it('gives a job no tool at all', async () => {
            const limits = assistantJobLimits(root);
            expect(limits.tools).toBe('host-only');
            expect(limits.dir.startsWith(`${root}/`)).toBe(true);
            const job = readFileSync(join(process.cwd(), 'src/core/clients/llm/opencode-provider.ts'), 'utf-8');
            expect(job.includes('limits: embed.assistantJobLimits(')).toBe(true);
            expect(job.includes('mcpServers')).toBe(false);
        });

        rmSync(root, { recursive: true, force: true });
    });
};
