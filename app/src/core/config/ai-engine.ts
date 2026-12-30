/**
 * Whether an AI may be asked. There is one way to one: the agent the person has in the assistant, which also runs
 * every job without a chat (ADR 0002). `LLM_PROVIDER` can only switch it off.
 *
 * No `@lotsman/*` here, so that asking costs nothing.
 */

import { isAssistantEnabled } from './assistant-preference.ts';

/** `LLM_PROVIDER` values that mean "no AI on purpose". */
const OFF: ReadonlySet<string> = new Set(['none', 'off', 'aus']);
/** The one provider there is, by the name it has in older configurations. */
const AGENT = 'opencode';

/** What `LLM_PROVIDER` says. `gone`: it names a provider of an earlier version, `claude` or `scaleway`. */
export function aiSwitch(env: Record<string, string | undefined> = process.env): 'on' | 'off' | 'gone' {
    const name = env.LLM_PROVIDER?.trim().toLowerCase();
    if (!name || name === AGENT) return 'on';
    return OFF.has(name) ? 'off' : 'gone';
}

/**
 * Whether the assistant may read a document for the person: they said yes, and `LLM_PROVIDER` does not switch the
 * AI off. A frontend asks before it offers such a job, so without an AI the button is not there.
 */
export function aiJobsOffered(): boolean {
    return isAssistantEnabled() && aiSwitch() !== 'off';
}
