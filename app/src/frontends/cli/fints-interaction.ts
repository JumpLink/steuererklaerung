/**
 * The terminal's answer to a bank's questions — the CLI half of the {@link FinTSInteraction} seam.
 *
 * This is the behaviour the FinTS client used to carry inline: readline on stdin, progress on
 * stderr. It lives here now because a terminal prompt is a property of the terminal frontend, not
 * of the FinTS protocol, and keeping it in the client is what made the native app unable to
 * complete a single sync.
 */

import type { FinTSInteraction, PinRequest, TanRequest } from '../../core/clients/fints/interaction.ts';
import { readHiddenLine, readVisibleLine } from './catalog-commands.ts';

export const terminalFinTSInteraction: FinTSInteraction = {
    async requestTan(request: TanRequest): Promise<string> {
        if (request.challenge) process.stderr.write(`\nTAN Challenge: ${request.challenge}\n`);
        return readVisibleLine('TAN: ');
    },
    requestPin(request: PinRequest): Promise<string> {
        return readHiddenLine(`PIN for "${request.accountName}" (${request.blz}): `);
    },
    notify(message: string): void {
        process.stderr.write(`${message}\n`);
    },
};
