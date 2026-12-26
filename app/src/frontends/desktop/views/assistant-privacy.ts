/**
 * What leaves the computer when somebody uses the assistant: the short text beside the switch (welcome,
 * settings). The page behind "What is sent?" is `assistent-datenschutz-dialog.blp`, the long form is
 * `docs/privacy.md`, section 5; a change to one is a change to all.
 */

import { _ } from '../i18n.ts';

/** Beside the switch: what goes out, to whom, and that nothing happens without a message. */
export function assistantPrivacyShort(): string {
    return _(
        'When you ask something, your question and what the assistant looks up to answer it go to the AI provider ' +
            'you choose. This can include names, amounts and account numbers. Nothing is sent before you ask.',
    );
}
