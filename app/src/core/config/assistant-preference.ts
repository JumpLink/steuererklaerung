/**
 * Whether the AI assistant is on — the ONE answer the desktop panel, the web nav, `/api/chat` and every
 * AI job ask.
 *
 * The switch is per user (`settings.json` → `aiAssistant`), not manifest data: it is this person's
 * consent to send questions to an AI provider, the welcome asks it before any manifest exists,
 * and a manifest may be shared by several people.
 *
 * **Off until the person says yes.** Never asked is not a yes: no setting, or a manifest's
 * `app.assistant.enabled` (its default is `true`, and somebody else may have written it), counts as no.
 * Until 2026-12-26 an undecided person had it on; no released build ever offered it, so nobody loses it.
 *
 * Independent of the MCP server switch: that one is about clients the person connects themselves.
 *
 * The BUILD decides before the person does ({@link assistantOffered}): a build that does not
 * offer the assistant answers `false` whatever the settings say — and writes nothing, so an
 * existing `aiAssistant: true` survives untouched.
 */

import { assistantNotOfferedMessage, assistantOffered } from './assistant-offered.ts';
import { _ } from '../lib/i18n.ts';
import { loadUserSettings, type UserSettings } from './user-settings.ts';

let override: boolean | null = null;

/** Test seam: pretend the person said yes or no (`null` asks the settings again). The build still comes first. */
export function setAssistantEnabledOverride(value: boolean | null): void {
    override = value;
}

export function isAssistantEnabled(user?: UserSettings): boolean {
    if (!assistantOffered()) return false;
    if (user === undefined && override !== null) return override;
    return (user ?? loadUserSettings()).aiAssistant === true;
}

/** Why an AI step is refused while {@link isAssistantEnabled} says no, and what to do instead. */
export function assistantOffMessage(): string {
    return assistantOffered()
        ? _('The AI assistant is switched off. Switch it on under Settings → General, or enter the values by hand.')
        : `${assistantNotOfferedMessage()} ${_('Enter the values by hand.')}`;
}
