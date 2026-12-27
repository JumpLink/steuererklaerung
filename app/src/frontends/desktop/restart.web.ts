/** The server decides which data it shows; a page cannot start it again. */

import { runAction } from '../../core/commands/catalog/run.ts';

export const canRestart = () => false;
export const restartInMode = () => undefined;
export function rememberMode(mode: 'demo' | 'own'): void {
    void runAction('patch_user_settings', { patch: { preferredMode: mode } }, { origin: 'desktop' });
}
