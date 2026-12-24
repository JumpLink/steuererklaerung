/**
 * Whether the built-in AI assistant is on — the ONE answer the desktop panel, the web nav and
 * `/api/chat` all ask.
 *
 * The switch is per user (`settings.json` → `aiAssistant`), not manifest data: it is this person's
 * consent to send questions to an AI provider, the welcome asks it before any manifest exists,
 * and a manifest may be shared by several people. The manifest's `app.assistant.enabled` predates
 * that and is read ONLY while the person has never decided — so an installation that switched the
 * assistant off there keeps it off, and nothing is migrated or written.
 *
 * Independent of the MCP server switch: the built-in assistant gets its tools in-process.
 *
 * The BUILD decides before the person does ({@link assistantOffered}): a build that does not
 * offer the assistant answers `false` whatever the settings say — and writes nothing, so an
 * existing `aiAssistant: true` survives untouched.
 */

import { loadAppSettings } from './accessors.ts';
import { assistantNotOfferedMessage, assistantOffered } from './assistant-offered.ts';
import { _ } from '../lib/i18n.ts';
import { getManifestPath } from './manifest.ts';
import { loadUserSettings, type UserSettings } from './user-settings.ts';

export function isAssistantEnabled(
    user: UserSettings = loadUserSettings(),
    manifestPath: string = getManifestPath(),
): boolean {
    if (!assistantOffered()) return false;
    if (user.aiAssistant !== undefined) return user.aiAssistant;
    try {
        return loadAppSettings(manifestPath).assistant.enabled;
    } catch {
        // No (readable) manifest: the behaviour from before the switch existed — available.
        return true;
    }
}

/** Why an AI step is refused while {@link isAssistantEnabled} says no, and what to do instead. */
export function assistantOffMessage(): string {
    return assistantOffered()
        ? _('The AI assistant is switched off. Switch it on under Settings → General, or enter the values by hand.')
        : `${assistantNotOfferedMessage()} ${_('Enter the values by hand.')}`;
}
