/**
 * Whether this BUILD offers the AI assistant at all — the one question above every
 * per-user preference, asked by the desktop window, the settings, the welcome, the web nav and
 * every job that would reach an LLM.
 *
 * `false` is not "off by default" but not offered: no pane, no toggle, no setting, no welcome page, and
 * no background job that could start a provider. 0.1.0 to 0.1.9 shipped like that. With `true` the
 * assistant is there and stays off until the person switches it on (`isAssistantEnabled`).
 *
 * Above the person's own switch, never instead of it: an installation whose `settings.json` says
 * `aiAssistant: true` is read as before and left untouched, whatever this says.
 */

import { _ } from '../lib/i18n.ts';

/** The one place that decides it. Both values are tested (`assistant-offered.test.ts`). */
const ASSISTANT_OFFERED: boolean = true;

let override: boolean | null = null;

/**
 * Say it for this process, `null` for the constant again. The phone calls it with `false`: the agents are
 * programs, and Android starts none for an app. The tests use it for both answers.
 */
export function setAssistantOfferedOverride(value: boolean | null): void {
    override = value;
}

/** @see ASSISTANT_OFFERED */
export function assistantOffered(): boolean {
    return override ?? ASSISTANT_OFFERED;
}

/**
 * What to tell a person who reached an AI path anyway (a CLI command, an MCP tool). Built on
 * call, not at module level, so the frontend's translator is registered by then.
 */
export function assistantNotOfferedMessage(): string {
    return _('This version has no built-in AI assistant.');
}
