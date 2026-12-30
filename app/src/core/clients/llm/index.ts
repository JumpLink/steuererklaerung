/**
 * The way to the AI for every job without a chat: the assistant's own agent through lotsman's `runJob` (ADR 0002),
 * so there is one login and one set of limits. `LLM_MODEL` names another model; `LLM_PROVIDER=none` switches it off.
 */

import { extractJsonCandidate, parseJsonLeniently } from '@steuererklaerung/shared';

import { aiSwitch } from '../../config/ai-engine.ts';
import { assistantNotOfferedMessage, assistantOffered } from '../../config/assistant-offered.ts';
import { assistantOffMessage, isAssistantEnabled } from '../../config/assistant-preference.ts';
import { AiJobError } from './job-error.ts';
import { OpencodeProvider } from './opencode-provider.ts';
import type { LLMJsonOptions, LLMJsonResult, LLMProvider } from './types.ts';

export type {
    LLMProvider,
    LLMCompleteOptions,
    LLMJsonOptions,
    LLMJsonResult,
    LLMResult,
    LLMTelemetry,
} from './types.ts';
export { OpencodeProvider } from './opencode-provider.ts';
export { AiJobError, aiJobErrorMessage, type AiJobErrorKind } from './job-error.ts';

/** The message for a function that needs an AI when `LLM_PROVIDER` says none — German, ready to show. */
export const AI_NOT_CONFIGURED_MESSAGE =
    'Dafür ist eine KI nötig, und LLM_PROVIDER schaltet sie ab. Entferne den Eintrag, um den Assistenten zu ' +
    'benutzen, oder trage die Angaben von Hand ein. Es ist keine eingerichtet.';

/**
 * For somebody whose `LLM_PROVIDER` names a provider of an earlier version. A document never goes to another place
 * than the person set, so this is said instead of asking the agent.
 */
export const AI_PROVIDER_GONE_MESSAGE =
    'LLM_PROVIDER nennt einen Anbieter, den es nicht mehr gibt. Entferne den Eintrag und verbinde den Anbieter im ' +
    'Assistenten: Er liest auch die Belege.';

let providerOverride: LLMProvider | null = null;

/** Test seam: make {@link getLLMProvider} return this provider (null removes it). */
export function setLLMProviderOverride(provider: LLMProvider | null): void {
    providerOverride = provider;
}

/**
 * The one place every AI job passes through, so it is also where a build without the assistant
 * ({@link assistantOffered}) stops, and a person who has not switched it on: without that yes nothing is looked for
 * and nothing is started. The test seam above it is checked first: a test that injects its own provider never
 * reaches a real one anyway.
 */
export function getLLMProvider(): LLMProvider {
    if (providerOverride) return providerOverride;
    if (!assistantOffered()) throw new Error(assistantNotOfferedMessage());
    const wanted = aiSwitch();
    if (wanted === 'off') throw new Error(AI_NOT_CONFIGURED_MESSAGE);
    if (!isAssistantEnabled()) throw new Error(assistantOffMessage());
    if (wanted === 'gone') throw new Error(AI_PROVIDER_GONE_MESSAGE);
    return new OpencodeProvider();
}

/**
 * One completion whose answer is a value of `opts.schema`, or an {@link AiJobError}.
 *
 * The agent's answer is validated inside lotsman's `runJob`. A provider that only answers with text is read here
 * (fences, prose, `jsonrepair`) and then held to the same schema, so both fail the same way: `'malformed'` for no
 * JSON, `'invalid'` for the wrong shape.
 * Neither error keeps the answer or the schema's complaint; both are about a private document.
 */
export async function completeJson<T>(provider: LLMProvider, opts: LLMJsonOptions<T>): Promise<LLMJsonResult<T>> {
    if (provider.completeJson) return provider.completeJson(opts);
    const { schema, ...rest } = opts;
    const { text, telemetry } = await provider.complete({ ...rest, json: true }).catch((err: unknown) => {
        // Each provider words an abort its own way; the callers know one.
        throw opts.signal?.aborted ? new AiJobError('cancelled') : err;
    });
    const parsed = parseJsonLeniently(extractJsonCandidate(text) ?? text);
    if (parsed == null || typeof parsed !== 'object') throw new AiJobError('malformed');
    const checked = schema.safeParse(parsed);
    if (!checked.success) throw new AiJobError('invalid');
    return { value: checked.data, telemetry };
}
