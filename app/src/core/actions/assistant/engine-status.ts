/**
 * What the assistant runs on, and whether it answers — for the row in the settings.
 *
 * The commonest state on a fresh installation is "nobody is logged in", and it must be readable there before
 * anybody types a question and waits.
 *
 * The probe deliberately asks the model something trivial rather than pinging a URL: an endpoint
 * that answers proves nothing about credentials, and credentials are what actually fail here.
 */

import type { AgentCommand, LoginSession } from '@lotsman/core';

import { llmProviderName } from '../../config/ai-engine.ts';
import { isAssistantEnabled } from '../../config/assistant-preference.ts';
import { getLLMProvider } from '../../clients/llm/index.ts';
import { _, fmt } from '../../lib/i18n.ts';

export interface EngineStatus {
    /** Provider id as configured (`claude` | `scaleway` | `opencode`). */
    provider: string;
    /** The model that would be used. */
    model: string;
    /** Where the provider choice comes from — env override, or the built-in default. */
    source: 'env' | 'default';
}

/** The engine as configured, without contacting anything. */
export function engineStatus(): EngineStatus {
    const configured = process.env.LLM_PROVIDER?.trim();
    const provider = getLLMProvider();
    return {
        provider: llmProviderName(),
        model: provider.model,
        source: configured ? 'env' : 'default',
    };
}

/**
 * Whether the assistant could answer — asked without running a job.
 *
 * - `connected`: at least one provider (or a local custom one) is logged in.
 * - `none`: the agent answered and nobody is logged in; the person has to connect a provider first.
 * - `no-agent`: there is no agent on this computer yet; the assistant's first page offers one.
 * - `unknown`: this engine has no cheap way to tell, or the question failed. Say nothing then —
 *   the probe button is the honest answer for those.
 */
export type EngineConnection = 'connected' | 'none' | 'no-agent' | 'unknown';

export interface EngineConnectionDeps {
    /** Test seam: the real login server is never opened in a test. */
    probe?: {
        open?: (agent: AgentCommand) => Promise<LoginSession>;
        reason?: (agent: AgentCommand) => string | null;
        timeoutMs?: number;
    };
    command?: AgentCommand;
}

/**
 * Only the `opencode` engine can say: lotsman reads the provider catalog off a private login server
 * that is closed again at once. `claude` authenticates inside the Agent SDK and `scaleway` is a bare
 * API key, so neither has a question cheaper than {@link probeEngine} — they are `unknown`.
 */
export async function engineConnection(deps: EngineConnectionDeps = {}): Promise<EngineConnection> {
    try {
        // Asking starts the agent's login server for a moment, so it needs the person's yes like everything else.
        if (!isAssistantEnabled() || llmProviderName() !== 'opencode') return 'unknown';
        const lotsman = await import('@lotsman/core');
        let command = deps.command;
        if (!command) {
            const embed = await import('./lotsman-embed.ts');
            const found = await embed.resolveLotsmanAgent();
            if (!found) return 'no-agent';
            command = found.agent.command;
        }
        const facts = await lotsman.probeConnections(command, deps.probe);
        return facts.kind === 'connected' || facts.kind === 'none' ? facts.kind : 'unknown';
    } catch {
        return 'unknown';
    }
}

export interface EngineProbeResult {
    ok: boolean;
    /** Ready to show. */
    message: string;
    /** Round-trip in ms — only meaningful when `ok`. */
    durationMs: number;
}

/**
 * Ask the engine one trivial question and report what came back.
 *
 * Costs a few tokens on purpose. Anything cheaper — reading a key from the environment, opening a
 * socket — answers a different question than "will the assistant work when I press send", which is
 * the only question worth a button.
 */
export async function probeEngine(): Promise<EngineProbeResult> {
    const started = Date.now();
    try {
        const provider = getLLMProvider();
        const result = await provider.complete({
            system: 'Antworte mit genau einem Wort.',
            user: 'Sag "bereit".',
            maxTokens: 16,
        });
        const durationMs = Date.now() - started;
        const text = result.text.trim().slice(0, 40);
        return {
            ok: true,
            message: fmt(_('The AI answered after {seconds} seconds: “{text}”'), {
                seconds: (durationMs / 1000).toFixed(1),
                text,
            }),
            durationMs,
        };
    } catch (err) {
        return {
            ok: false,
            message: err instanceof Error ? err.message : String(err),
            durationMs: Date.now() - started,
        };
    }
}
