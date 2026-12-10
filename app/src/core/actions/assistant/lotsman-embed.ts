/**
 * The decisions behind the lotsman assistant pane — every one of them, and none of the GTK.
 *
 * lotsman is an ACP client: it starts a coding agent (opencode) as a SUBPROCESS and talks to it over
 * stdio. That is a different animal from the built-in assistant, which calls an LLM provider
 * in-process, and the difference is exactly why the choice is explicit and why this file exists
 * apart from the widget. Five things have to be true before a single process is spawned, and all
 * five are decided here so a test can check them without a display:
 *
 *   1. **AI is on.** `isAssistantEnabled()` is the person's consent, unchanged. With it off,
 *      {@link lotsmanEmbedPlan} returns `null`, the pane is never built, and nothing is started —
 *      "no AI" stays an option in the literal sense, not as a hidden-but-running one.
 *   2. **This engine was chosen.** `aiEngine` defaults to `builtin`, so an existing installation
 *      sees no change until someone picks lotsman in Settings.
 *   3. **The agent writes under OUR data directory**, not into `$XDG_DATA_HOME/lotsman`. A session
 *      file holds the text of conversations about this person's tax data; it belongs with the rest
 *      of that data, in a 0700 directory, declared as `state` in `.werkstatt-state.json` — not
 *      mixed into another app's history. `lotsmanPathsUnder` is lotsman's seam for precisely this.
 *   4. **The tools it gets are the write catalogue, in two tiers** (ADR 0005). The agent reaches this
 *      app through this app's own MCP server, started with `STEUER_ASSISTANT=1`: the manifest's
 *      `mcp.groups` and `mcp.allowWrite` decide what is exposed, and the server then takes a
 *      backup before the first write and logs every one. Tier A tools (`submit_filing`, locking,
 *      sign-off, deletions) are `hostConfirmed`: the app's own dialog, one call, never an always
 *      ({@link lotsmanHostTools}). Tier B goes through lotsman's dialog, always-allow scoped to the
 *      session. `STEUER_MCP_READONLY` stays for external clients and unattended jobs.
 *   5. **A free hosted model may answer — with a warning, not a block** (issue #95, ADR 0002). The
 *      pane passes no `modelPolicy`, so `LotsmanChat` shows its warning card above the message field
 *      while a free model is selected: the provider may store and train on what is sent. Everything
 *      this pane can read arrives through the MCP server above, so the person sees where it goes
 *      and decides. {@link LOTSMAN_MODEL_POLICY} stays for unattended jobs, which show no card.
 *
 * **What the gate can and cannot do.** {@link assistantGateAnswer} answers the agent's
 * `session/request_permission`: it declines tier A tools and the agent's own destructive kinds
 * outright and asks the person about tier B and everything else. It is a RESTRICTION —
 * `HostGateAnswer` has no value that approves, so no answer from here can widen what lotsman would
 * otherwise allow. It sees tool calls and nothing
 * else: it cannot see, and therefore cannot police, which MODEL the agent uses. That is point 5's
 * job, and it must not be claimed of the gate.
 *
 * Pure: no GTK, no spawning, and the only disk it touches is the one `mkdir` in
 * {@link ensureLotsmanDataRoot}. The panel builds the widget from a plan; everything above is here.
 */

import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

import {
    AgentInstallError,
    BUNDLED_AGENTS,
    denyFreeHostedModels,
    distFor,
    gatherResolveContext,
    installAgent,
    isInstalled,
    lotsmanPathsUnder,
    resolveDefaultWithNote,
    type AgentChoice,
    type BundledAgent,
    type DefaultResolution,
    type ResolveContext,
    type LotsmanPaths,
    type HostToolPolicy,
    type McpServer,
    type ModelPolicy,
} from '@lotsman/core';

import { isAssistantEnabled } from '../../config/assistant-preference.ts';
import { loadAppSettings } from '../../config/accessors.ts';
import { MCP_READONLY_ENV } from '../../config/mcp-readonly.ts';
import { DEFAULT_ASSISTANT_AUTONOMY, type AssistantAutonomy } from '../../config/schema/app-settings.ts';
import { loadUserSettings, type UserSettings } from '../../config/user-settings.ts';
import { userDataDir } from '../../paths.ts';
import { MCP_SERVER_NAME, resolveMcpLaunch, type McpInstallation, type McpLaunch } from '../mcp-clients.ts';
import { ASSISTANT_ENV } from './change-log.ts';
import { TIER_A_HOST_CONFIRMED, writeTierOf } from './write-tiers.ts';

/** Subdirectory of the app's data directory that is lotsman's alone. */
export const LOTSMAN_DATA_DIR_NAME = 'assistant-agent';

/** Dev hook: pick the engine without touching the person's settings. */
export const AI_ENGINE_ENV = 'STEUER_APP_AI_ENGINE';

export type AiEngine = 'builtin' | 'lotsman';

/** What an installation from before `aiEngine` existed has — the assistant it has always had. */
export const DEFAULT_AI_ENGINE: AiEngine = 'builtin';

/**
 * Which assistant to show. The environment wins so a developer can start either one, but only with
 * a value that names an engine: a typo falls back to the setting rather than silently to a default.
 */
export function resolveAiEngine(
    settings: UserSettings = loadUserSettings(),
    env: Record<string, string | undefined> = process.env,
): AiEngine {
    const raw = env[AI_ENGINE_ENV]?.trim().toLowerCase();
    if (raw === 'builtin' || raw === 'lotsman') return raw;
    return settings.aiEngine ?? DEFAULT_AI_ENGINE;
}

/** `<app data dir>/assistant-agent` — the root lotsman resolves all of its paths under. */
export function lotsmanDataRoot(appDataDir: string = userDataDir()): string {
    return join(appDataDir, LOTSMAN_DATA_DIR_NAME);
}

/**
 * The launch for the server the PANE gets: the installation's own, plus `STEUER_ASSISTANT=1`, which
 * switches on the write guard, the backup and the change log in the server child. It is NOT
 * read-only any more (ADR 0005); what is exposed is the manifest's `mcp.groups` / `mcp.allowWrite`.
 *
 * The one place `assistant` is set. `mcpClientSnippets` keeps the installation untouched, so what an
 * externally-configured client is handed does not change by a byte.
 */
export function lotsmanMcpLaunch(
    inst: McpInstallation,
    autonomy: AssistantAutonomy = DEFAULT_ASSISTANT_AUTONOMY,
): McpLaunch {
    return resolveMcpLaunch({ ...inst, assistant: true, autonomy });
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
 * What the pane tells lotsman about tool calls: tier A tools are the app's to confirm and never
 * covered by an always-allow; an always-allow for the rest lives only as long as the session.
 */
export function lotsmanHostTools(): HostToolPolicy {
    return { hostConfirmed: TIER_A_HOST_CONFIRMED, alwaysAllow: 'session' };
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

/**
 * Tool kinds the person is never asked about when the call is NOT one of this app's own write
 * tools: the agent's built-in file edits and shell commands. The agent is here to work on this
 * person's bookkeeping through the MCP server, not on the machine, so declining is the honest
 * answer — it is told no straight away instead of making someone dismiss a dialog.
 *
 * The kind is NOT how this app's writes are told apart. ACP says `edit` for `buchung_bestaetigen`
 * and for `submit_filing` alike; the tier tables decide those (see {@link assistantGateAnswer}).
 *
 * `fetch` is deliberately NOT here. It is how an agent looks up a Gesetzestext or a BMF page, which
 * is useful; the person sees the URL in the dialog and decides. The kinds are lotsman's own
 * vocabulary (`PermissionView.kind`), not the agent's wording.
 */
const DECLINED_TOOL_KINDS: ReadonlySet<string> = new Set(['delete', 'move', 'edit', 'write', 'execute']);

/**
 * `'decline'` or `'ask'` — never an approval; `HostGateAnswer` has no such value by design.
 *
 * A write tool of this app is judged by its tier (ADR 0005), not by its kind:
 *   - tier A is declined. Lotsman may never approve it; the app's own dialog does, and lotsman routes
 *     such a call there (`hostTools.hostConfirmed`) without consulting this gate. A tier A name that
 *     reaches the gate anyway means that routing is missing, and the one safe answer is no.
 *   - tier B is asked, so lotsman's dialog puts it to the person.
 * Anything else falls back to the kind: the agent's own writes and commands stay declined. The name
 * is read off `tool`, which is the agent's own sentence and may not carry the MCP name; an unrecognised
 * one is declined by its kind, never asked about because of it.
 */
export function assistantGateAnswer(view: { tool: string; kind: string }): 'ask' | 'decline' {
    const tier = writeTierOf(view.tool);
    if (tier === 'A') return 'decline';
    if (tier === 'B') return 'ask';
    return DECLINED_TOOL_KINDS.has(view.kind.trim().toLowerCase()) ? 'decline' : 'ask';
}

/**
 * Which models an UNATTENDED job may reach (`runJob` in `opencode-provider.ts`) — lotsman's
 * ready-made rule, unmodified. The interactive pane does not use it: there the person sees lotsman's
 * warning card and decides; a background job has nobody to warn, so it stays closed.
 *
 * `denyFreeHostedModels` is `isFreeModel`'s answer turned into a policy: anything lotsman
 * recognises as free (an id ending in `-free`, plus `opencode/big-pickle`), and an empty id. The widget hides those
 * models from the dropdown and REFUSES a prompt while one is selected; it never switches the model
 * for the person, so the choice stays theirs and is only narrowed. Fail-closed on both edges lotsman
 * documents: a policy that throws is a deny, and so is a model lotsman cannot identify.
 *
 * **It narrows models, not providers.** The pane offers every provider lotsman supports
 * (`providerOnboarding: true`), and a provider that serves both paid and free models stays usable
 * with the paid ones. A free model is refused however it got selected — through the login dialog, a
 * provider the person connected earlier, or an agent config that names one.
 *
 * **Its one known gap, deliberately not papered over here:** an id the list does not recognise is
 * ALLOWED, because the rule names free models rather than paid ones and denying the unrecognised
 * would deny nearly every model including the paid ones. An allowlist would close that gap and
 * would also need this app to maintain a list of every model it considers acceptable — a list that
 * rots silently and locks the person out of a model they pay for. The suffix rule is what catches
 * the one concrete case measured so far: `opencode/fledge-alpha-free`, what an opencode with no
 * provider connected answers with by default.
 */
export const LOTSMAN_MODEL_POLICY: ModelPolicy = denyFreeHostedModels;

/** Everything the panel needs to build a chat — and proof that it is allowed to. */
export interface LotsmanEmbedPlan {
    /** lotsman's data root, under the app's own. Created by {@link ensureLotsmanDataRoot}. */
    dataRoot: string;
    paths: LotsmanPaths;
    /** This app's MCP server, marked as the assistant's, as the only server the agent gets. */
    mcpServers: McpServer[];
    /** Tier A confirmation by the app, always-allow per session — see {@link lotsmanHostTools}. */
    hostTools: HostToolPolicy;
    /** The directory a new conversation runs in — the data root, never a source checkout. */
    cwd: string;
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

    const dataRoot = lotsmanDataRoot(options.appDataDir ?? userDataDir());
    return {
        dataRoot,
        paths: lotsmanPathsUnder(dataRoot),
        mcpServers: lotsmanMcpServers(
            lotsmanMcpLaunch(options.installation, options.autonomy ?? loadAssistantAutonomy()),
        ),
        hostTools: lotsmanHostTools(),
        cwd: dataRoot,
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

/** What the "no agent" page may offer: lotsman's pinned opencode, downloaded for this person on request. */
export interface AgentInstallOffer {
    agent: BundledAgent;
    /** Download size in whole megabytes, rounded up — what the consent dialog names. */
    megabytes: number;
}

/**
 * The install offer for this machine, or `null` when there is nothing to offer: the catalog has no
 * pin for this platform, or the pinned copy is already there (then the agent resolved, or the
 * failure is something else a download would not fix).
 *
 * Only the pin in lotsman's catalog is ever fetched — no "latest", no URL from this app. The person
 * is asked first; the offer only describes what asking would be about.
 */
export function agentInstallOffer(
    paths: LotsmanPaths,
    platform: NodeJS.Platform = process.platform,
    arch: string = process.arch,
): AgentInstallOffer | null {
    const agent = BUNDLED_AGENTS.find((entry) => entry.id === 'opencode');
    if (!agent) return null;
    const dist = distFor(agent, platform, arch);
    if (!dist || isInstalled(agent, paths.dataDir)) return null;
    return { agent, megabytes: Math.ceil(dist.size / 1_000_000) };
}

/**
 * Download and unpack the offered agent under `<dataDir>/agent-binaries`. Resolves with `null` on
 * success and with lotsman's own message on failure, so the caller shows a sentence rather than a
 * stack. Anything that is not an {@link AgentInstallError} is a bug and is rethrown.
 */
export async function installOfferedAgent(
    offer: AgentInstallOffer,
    paths: LotsmanPaths,
    options: { fetch?: typeof fetch } = {},
): Promise<string | null> {
    try {
        await installAgent(offer.agent, paths.dataDir, options);
        return null;
    } catch (error) {
        if (error instanceof AgentInstallError) return error.message;
        throw error;
    }
}

export type AgentSource = 'bundled' | 'host';

/** The opencode other people configure: the one shipped with the app, in its own isolated config. */
export const DEFAULT_AGENT_SOURCE: AgentSource = 'bundled';

/**
 * The Flatpak has no way to reach the person's own opencode: that needs `org.freedesktop.Flatpak`
 * (host spawn), which the sandbox deliberately lacks.
 */
export function agentSourceLockedToBundled(): boolean {
    return !!process.env.FLATPAK_ID;
}

/** Which opencode the person chose; unset is {@link DEFAULT_AGENT_SOURCE}. Always bundled in a Flatpak. */
export function resolveAgentSource(settings: UserSettings = loadUserSettings()): AgentSource {
    if (agentSourceLockedToBundled()) return 'bundled';
    return settings.aiAgentSource ?? DEFAULT_AGENT_SOURCE;
}

/**
 * The agent the pane AND the one-shot jobs start. The choice is always passed to lotsman explicitly —
 * without one lotsman prefers a host install, which would put the person's own login behind an app
 * default. A choice that cannot be honoured falls back per lotsman and comes back as `note` (and
 * `agent: null` when nothing runs, which is the pane's no-agent page / a job's `no-agent`).
 */
export function resolveLotsmanAgentIn(context: ResolveContext, source: AgentSource): DefaultResolution {
    const setting: AgentChoice = { id: 'opencode', source };
    return resolveDefaultWithNote(context, setting);
}

/**
 * One resolver for both, so a job never runs on a different agent than the conversation beside it.
 * (A recorded session is resumed by `resolveRecorded` in the pane; a job has no session to resume.)
 *
 * `gatherResolveContext(paths, false)` — no `--version` spawn, nothing waits on a child process.
 */
export function resolveLotsmanAgent(
    paths: LotsmanPaths,
    source: AgentSource = resolveAgentSource(),
): DefaultResolution {
    return resolveLotsmanAgentIn(gatherResolveContext(paths, false), source);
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
