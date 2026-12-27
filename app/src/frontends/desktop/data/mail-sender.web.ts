/** A browser cannot talk to a mail server. */

import type { MailSender } from '../../../core/mail/mail-sender.ts';

const missing = async (): Promise<never> => {
    throw new Error('A browser sends no mail.');
};

export const desktopMailSender: MailSender = { verify: missing, send: missing };
