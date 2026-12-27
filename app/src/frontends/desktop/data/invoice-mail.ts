/**
 * Mailing an invoice from this computer: the password from its keyring, the connection to the mail server, the copy
 * in the Sent folder. The two WRITES a send produces (the note on the invoice, the history row) are actions, so
 * they are journalled like every other write.
 */

import { gioMailConnector } from '../../../core/clients/imap/index.ts';
import {
    sendInvoiceEmail,
    type InvoiceMailRequest,
    type SendInvoiceEmailDeps,
    type SendInvoiceEmailResult,
} from '../../../core/actions/send-invoice-email.ts';
import { getOutgoingInvoicePdfBytes } from '../../../core/actions/outgoing-invoices.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import type { MailAccountConfig } from '../../../core/config/index.ts';
import { smtpAccountFor } from '../../../core/mail/mail-sender.ts';
import { appendSentCopy } from '../../../core/mail/sent-copy.ts';
import { _ } from '../i18n.ts';
import { lookupMailPassword } from './mail-secret.ts';
import { desktopMailSender } from './mail-sender.ts';

/** What the person wrote. Who sends it follows from the account. */
export type InvoiceMail = Omit<InvoiceMailRequest, 'from' | 'account'>;

export const mailPasswordStored = (entityId: string): boolean => !!lookupMailPassword(entityId);

function depsFor(
    { entityId, invoiceId, invoiceNumber }: InvoiceMail,
    account: MailAccountConfig,
    password: string,
): SendInvoiceEmailDeps {
    const invoice = { entityId, invoiceId, invoiceNumber };
    return {
        sender: desktopMailSender,
        loadPdf: () => getOutgoingInvoicePdfBytes(entityId, invoiceId),
        recordSent: async (log) => {
            await runAction('record_invoice_sent', { ...invoice, ...log }, { origin: 'desktop' });
        },
        recordAttempt: async (attempt) => {
            await runAction('record_invoice_mail_attempt', { ...invoice, ...attempt }, { origin: 'desktop' });
        },
        appendSentCopy: (message) => appendSentCopy({ connector: gioMailConnector, account, password, message }),
    };
}

/** With `confirm: false` nothing is sent: the answer is what would go out. */
export async function mailInvoice(
    mail: InvoiceMail,
    account: MailAccountConfig | null,
    opts: { confirm: boolean },
): Promise<SendInvoiceEmailResult> {
    const password = lookupMailPassword(mail.entityId);
    if (!account || !password) throw new Error(_('The sending account is not set up.'));
    const request = { ...mail, from: account.from, account: smtpAccountFor(account, password) };
    return sendInvoiceEmail(request, opts, depsFor(mail, account, password));
}
