/**
 * WHICH assistant this installation runs: a coding agent that lotsman starts (`lotsman`), or the old one that
 * calls an AI provider in process (`builtin`). Asked by the desktop pane, by the one-shot jobs and by the web
 * chat, so all three have the same engine and the same login.
 *
 * Never a replacement for the person's consent ({@link isAssistantEnabled}): with the assistant off neither
 * engine is built. No `@lotsman/*` here, so that asking costs nothing.
 */

import { isAssistantEnabled } from './assistant-preference.ts';
import { loadUserSettings, type UserSettings } from './user-settings.ts';

/** Dev hook: pick the engine without touching the person's settings. */
export const AI_ENGINE_ENV = 'STEUER_APP_AI_ENGINE';

export type AiEngine = 'builtin' | 'lotsman';

/** For everybody who did not choose one (ADR 0002, amendment of 2026-12-26). */
export const DEFAULT_AI_ENGINE: AiEngine = 'lotsman';

/**
 * The environment wins so a developer can start either one, but only with a value that names an engine: a typo
 * falls back to the setting rather than silently to a default.
 */
export function resolveAiEngine(
    settings: UserSettings = loadUserSettings(),
    env: Record<string, string | undefined> = process.env,
): AiEngine {
    const raw = env[AI_ENGINE_ENV]?.trim().toLowerCase();
    if (raw === 'builtin' || raw === 'lotsman') return raw;
    return settings.aiEngine ?? DEFAULT_AI_ENGINE;
}

/** LLM_PROVIDER values that mean "no AI on purpose". */
export const AI_OFF_NAMES: ReadonlySet<string> = new Set(['none', 'off', 'aus']);

/**
 * The provider's name: `LLM_PROVIDER` where it is set, else what belongs to the engine the person has. With
 * lotsman, the default, that is the assistant's own agent: one login for the chat and for every job.
 */
export function llmProviderName(): string {
    const configured = process.env.LLM_PROVIDER?.trim().toLowerCase();
    return configured || (resolveAiEngine() === 'lotsman' ? 'opencode' : 'claude');
}

/**
 * Whether the assistant may read a document for the person: they said yes, and `LLM_PROVIDER` does not switch the
 * AI off. A frontend asks before it offers such a job, so without an AI the button is not there.
 */
export function aiJobsOffered(): boolean {
    return isAssistantEnabled() && !AI_OFF_NAMES.has(llmProviderName());
}
