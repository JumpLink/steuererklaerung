/**
 * The decisions behind the assistant pane, and none of the GTK.
 *
 * lotsman is an ACP client: it starts a coding agent as a SUBPROCESS and talks to it over stdio. `EmbeddedChat`
 * (`@lotsman/widget`) does everything about agents: it takes the ones the person has, offers the download of
 * OpenCode where there is none, asks for a provider, and holds every agent to this app's tools. What is this
 * app's to decide is here, so a test can check it without a display:
 *
 *   1. **AI is on.** `isAssistantEnabled()` is the person's consent. With it off, {@link lotsmanEmbedPlan}
 *      returns `null`, the pane is never built, and nothing is looked for or started.
 *   2. **This engine was chosen**, which it is for everybody who did not choose the old one (`ai-engine.ts`).
 *   3. **The agent writes under OUR data directory** (`data-dir.ts`), 0700. A conversation holds the text of
 *      questions about this person's tax data; it belongs with that data, not into another app's history.
 *   4. **An agent has this app's MCP server and nothing else** (`limits`, lotsman's ADR 0062): no shell, no
 *      files, no web, nothing of the person's own settings, whichever agent it is. lotsman stands between
 *      the agent and the server, so every call passes {@link assistantGateAnswer} by its real name.
 *   5. **The server decides what a write needs, in three tiers** (ADR 0008). It is started with
 *      `STEUER_ASSISTANT=1` and the person's `assistant.autonomy`: it runs autonomous tools at once (after a
 *      backup and with a change log), queues approval tools until the person decides in the app, and never
 *      offers the withheld ones. {@link assistantLimits} asks in the chat only where the server does not ask,
 *      so nobody answers the same question twice.
 *   6. **Free hosted models do not answer.** Under limits lotsman takes them away by itself, and
 *      {@link LOTSMAN_MODEL_POLICY} refuses them for unattended jobs.
 *
 * Pure but for the folder {@link ensureLotsmanDataRoot} makes and what {@link resolveLotsmanAgent} looks up.
 */

import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

import {
    accountsFromSettings,
    AgentSetup,
    denyFreeHostedModels,
    lotsmanPathsUnder,
    type AgentSetupOptions,
    type HostLimits,
    type HostToolPolicy,
    type McpServer,
    type ModelPolicy,
    type ResolvedAgent,
} from '@lotsman/core';

import { loadAppSettings } from '../../config/accessors.ts';
import { resolveAiEngine } from '../../config/ai-engine.ts';
import { isAssistantEnabled } from '../../config/assistant-preference.ts';
import { MCP_READONLY_ENV } from '../../config/mcp-readonly.ts';
import { DEFAULT_ASSISTANT_AUTONOMY, type AssistantAutonomy } from '../../config/schema/app-settings.ts';
import { loadUserSettings, type UserSettings } from '../../config/user-settings.ts';
import { userDataDir, xdgConfigHome } from '../../paths.ts';
import { MCP_SERVER_NAME } from '../../config/mcp-server-name.ts';
import { resolveMcpLaunch, type McpInstallation, type McpLaunch } from '../mcp-clients.ts';
import { ASSISTANT_ASKS_ENV, ASSISTANT_ENV } from './change-log.ts';
import { lotsmanDataRoot } from './data-dir.ts';
import { hostConfirmedTools, unaskedTools, writeTierOf } from './write-tiers.ts';

/**
 * The launch for the server the PANE gets: the installation's own, plus `STEUER_ASSISTANT=1`, which
 * switches on the write guard, the backup and the change log in the server child, and the autonomy level.
 *
 * **Never through `flatpak run`.** lotsman starts this server as a child of the app, so in a Flatpak it is
 * inside the sandbox already, where there is no `flatpak`. The snippets for external clients keep that form:
 * those clients run on the other side.
 *
 * `ASSISTANT_ASKS_ENV` tells the server that the chat asks before each change under `confirm-writes`, so the
 * server need not queue the same question again. Only this launch sets it, and the agent never sees the
 * server's environment (lotsman's relay starts the server, not the agent).
 */
export function lotsmanMcpLaunch(
    inst: McpInstallation,
    autonomy: AssistantAutonomy = DEFAULT_ASSISTANT_AUTONOMY,
): McpLaunch {
    const launch = resolveMcpLaunch({ ...inst, flatpakId: undefined, assistant: true, autonomy });
    return { ...launch, env: { ...launch.env, [ASSISTANT_ASKS_ENV]: '1' } };
}

/**
 * The person's `assistant.autonomy`. A manifest that cannot be read yields the default rather than
 * an error: the pane must still open, and the server enforces the level it is handed.
 */
export function loadAssistantAutonomy(): AssistantAutonomy {
    try {
        return loadAppSettings().assistant.autonomy;
    } catch {
        return DEFAULT_ASSISTANT_AUTONOMY;
    }
}

/**
 * What the pane tells lotsman about tool calls: withheld tools are the app's to confirm and never
 * covered by an always-allow; an always-allow for the rest lives only as long as the session.
 */
export function lotsmanHostTools(): HostToolPolicy {
    return { hostConfirmed: hostConfirmedTools(), alwaysAllow: 'session' };
}

/** Which of this app's tools the chat asks nothing about, at this level: see {@link unaskedTools}. */
export function assistantLimits(autonomy: AssistantAutonomy): Pick<HostLimits, 'unasked'> {
    return { unasked: unaskedTools(autonomy) };
}

/** The launch as lotsman wants it: one stdio `McpServer`, its env as name/value pairs. */
export function lotsmanMcpServers(launch: McpLaunch, name: string = MCP_SERVER_NAME): McpServer[] {
    return [
        {
            name,
            command: launch.command,
            args: launch.args,
            env: Object.entries(launch.env).map(([key, value]) => ({
                name: key,
                value,
            })),
        },
    ];
}

/** Kinds that are declined for a tool that is NOT one of this app's writes. Under limits an agent has none of them. */
const DECLINED_TOOL_KINDS: ReadonlySet<string> = new Set(['delete', 'move', 'edit', 'write', 'execute']);

/**
 * `'decline'` or `'ask'` — never an approval; `HostGateAnswer` has no such value by design. Asked for every call,
 * also for those {@link assistantLimits} lets run without a question.
 *
 * A write tool of this app is judged by its tier (ADR 0008), not by its kind:
 *   - withheld is declined. The server never offers it; a call that arrives anyway is refused.
 *   - autonomous and approval pass on: to the person or to the server, whoever asks at this level.
 * Anything else falls back to the kind. An unrecognised name is declined by its kind, never let through because
 * of it.
 */
export function assistantGateAnswer(view: { tool: string; kind: string }): 'ask' | 'decline' {
    const tier = writeTierOf(view.tool);
    if (tier === 'withheld') return 'decline';
    if (tier !== null) return 'ask';
    return DECLINED_TOOL_KINDS.has(view.kind.trim().toLowerCase()) ? 'decline' : 'ask';
}

/**
 * Which models an UNATTENDED job may reach (`runJob` in `opencode-provider.ts`): lotsman's ready-made rule,
 * unmodified. Under limits lotsman refuses free hosted models by itself; this says it once more where nobody
 * watches, and it holds even if that ever changes.
 *
 * **It narrows models, not providers.** A free model is refused however it got selected: through the login
 * dialog, a provider the person connected earlier, or an agent config that names one. An empty id is refused too.
 *
 * **Its one known gap:** an id the list does not recognise is ALLOWED, because the rule names free models rather
 * than paid ones. An allowlist would close it and would need this app to keep a list of acceptable models, which
 * rots silently and locks people out of a model they pay for.
 */
export const LOTSMAN_MODEL_POLICY: ModelPolicy = denyFreeHostedModels;

/** Everything the panel needs to build a chat — and proof that it is allowed to. */
export interface LotsmanEmbedPlan {
    /** `EmbeddedChat`'s `dir`, under the app's own data. Created by {@link ensureLotsmanDataRoot}. */
    dataRoot: string;
    /** This app's MCP server, marked as the assistant's, as the only server the agent gets. */
    mcpServers: McpServer[];
    /** Host confirmation by the app, always-allow per session — see {@link lotsmanHostTools}. */
    hostTools: HostToolPolicy;
    /** Every agent is held to `mcpServers`; this says which of its tools run without a question in the chat. */
    limits: Pick<HostLimits, 'unasked'>;
}

export interface LotsmanEmbedOptions {
    installation: McpInstallation;
    settings?: UserSettings;
    env?: Record<string, string | undefined>;
    appDataDir?: string;
    /** Overridable for the test; the real one reads `settings.json` and the manifest. */
    assistantEnabled?: boolean;
    /** Overridable for the test; the real one reads `assistant.autonomy` from the manifest. */
    autonomy?: AssistantAutonomy;
}

/**
 * The plan, or `null` when this pane must not exist: AI switched off, or another engine chosen.
 *
 * `null` is the whole contract of point 1 above — the caller has nothing to build from, so there is
 * no path on which a process starts.
 */
export function lotsmanEmbedPlan(options: LotsmanEmbedOptions): LotsmanEmbedPlan | null {
    const settings = options.settings ?? loadUserSettings();
    const enabled = options.assistantEnabled ?? isAssistantEnabled(settings);
    if (!enabled) return null;
    if (resolveAiEngine(settings, options.env ?? process.env) !== 'lotsman') return null;

    const autonomy = options.autonomy ?? loadAssistantAutonomy();
    return {
        dataRoot: lotsmanDataRoot(options.appDataDir ?? userDataDir()),
        mcpServers: lotsmanMcpServers(lotsmanMcpLaunch(options.installation, autonomy)),
        hostTools: lotsmanHostTools(),
        limits: assistantLimits(autonomy),
    };
}

/**
 * Create the data root 0700 — `chmod` as well as the mode argument, because `mkdir`'s mode is
 * masked by the umask and an existing directory ignores it entirely. Same shape as
 * `saveUserSettings`.
 */
export function ensureLotsmanDataRoot(root: string): string {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    chmodSync(root, 0o700);
    return root;
}

/** What an unattended job is held to: no tool at all, since it hands over no server. */
export function assistantJobLimits(root: string): HostLimits {
    return { tools: 'host-only', dir: lotsmanPathsUnder(root).dataDir };
}

/** What a job starts: the agent, and the model the person picked for it in the chat. */
export interface JobAgent {
    agent: ResolvedAgent;
    model: string | null;
}

/**
 * The agent a one-shot job starts: the one the chat used last, else the one a new chat would start on. So a job
 * never runs on another agent, account or model than the conversation beside it. `null`: there is none yet, and
 * the assistant's first page is where the person gets one. Looks at this computer; starts no agent.
 */
export async function resolveLotsmanAgent(
    root: string = lotsmanDataRoot(),
    options: Partial<AgentSetupOptions> = {},
): Promise<JobAgent | null> {
    const setup = new AgentSetup({
        paths: lotsmanPathsUnder(root),
        accounts: () => accountsFromSettings(join(xdgConfigHome(), 'lotsman', 'settings.json')),
        ...options,
    });
    const look = await setup.look();
    const memory = setup.memory.read();
    const last = memory.agent;
    let agent = look.agent;
    if (last && look.agents.some(({ id, source }) => id === last.id && source === last.source)) {
        const again = await setup.resolve(last.id, last.source, last.account);
        if ('agent' in again) agent = again.agent;
    }
    if (agent === null) return null;
    return { agent, model: memory.byAgent?.[agent.command.id]?.model ?? null };
}

/** Whether a launch carries the assistant marker (direct env, or the Flatpak `--env=` form). */
export function launchIsAssistant(launch: McpLaunch): boolean {
    if (launch.env[ASSISTANT_ENV] === '1') return true;
    return launch.args.includes(`--env=${ASSISTANT_ENV}=1`);
}

/** Whether a launch really carries the read-only marker — what the test asserts on. */
export function launchIsReadOnly(launch: McpLaunch): boolean {
    const direct = launch.env[MCP_READONLY_ENV];
    if (direct) return direct !== '0' && direct !== 'false';
    // The Flatpak form passes the environment as `--env=K=V` flags; `flatpak run` filters the rest.
    return launch.args.includes(`--env=${MCP_READONLY_ENV}=1`);
}
