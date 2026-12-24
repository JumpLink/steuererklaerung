/**
 * Send the invoice mail of a recurring schedule — behind the catalog's `send_recurring_invoice_email`.
 *
 * It sends what {@link recurringEmail} previews, through the same {@link sendInvoiceEmail} the desktop
 * dialog uses: with the invoice PDF attached, a copy in the Sent folder, and the send noted on the
 * schedule and in the invoice's mail history. The preview may be read by anyone; the send is a mail in
 * the business's name to a customer, so it needs the person's approval (ADR 0008).
 *
 * The account, the recipient and the wording come from the entity's own setup, never from the caller:
 * an agent that may pick them would send the business's mail to an address of its choosing. The caller
 * repeats the recipient and the digest of the preview, so the person who approves sees where the mail
 * goes, and a mail that changed since (another address, another text) is refused.
 *
 * The password lives in the OS keyring, never in the manifest and never in the command's input.
 */

import { sendMessage, verifyAccount } from '@curlew/smtp';

import { gioMailConnector } from '../clients/imap/index.ts';
import { normalizeInvoiceStatus } from '../invoices/status.ts';
import { _, fmt } from '../lib/i18n.ts';
import { smtpAccountFor, type MailSender } from '../mail/mail-sender.ts';
import { appendSentCopy } from '../mail/sent-copy.ts';
import { secretStore } from '../secrets/store.ts';
import { getOutgoingInvoice } from './outgoing-invoices.ts';
import { recurringMail } from './recurring-invoices.ts';
import { defaultInvoiceMailDeps, sendInvoiceEmail, type SendInvoiceEmailDeps } from './send-invoice-email.ts';

/** The keyring entry of an entity's mail password — the same shape the desktop uses. */
const MAIL_PASSWORD_SERVICE = 'eu.jumplink.Steuererklaerung.MailPassword';

/** The mail to send, as the preview showed it. */
export interface RecurringMailRequest {
    /** The recurring schedule. */
    id: string;
    templateId?: string;
    /** The recipient of the preview. */
    to: string;
    /** The digest of the preview. */
    digest: string;
}

/** What the send produced. */
export interface RecurringMailSendResult {
    /** The schedule the mail went out for. */
    scheduleId: string;
    /** The recipient it went to. */
    to: string;
    /** The subject it went out with. */
    subject: string;
    /** The file name of the attached invoice. */
    attachment: string;
    /** The message id the server returned. */
    messageId: string;
    /** When it went out. */
    sentAt: string;
    /** The recipients the server accepted. */
    accepted: string[];
    /** The recipients the server refused. */
    rejected: string[];
    /** Set when the mail went out but could not be noted. Do NOT send again. */
    logError?: string;
    /** Set when the mail went out but the copy for the Sent folder failed. */
    sentCopyWarning?: string;
}

/** Everything that reaches out of the process; tests replace it. */
export interface RecurringMailPorts {
    sender: MailSender;
    /** The password of the entity's sending account, or null when none is stored. */
    password(entityId: string): string | null;
    /** The back-end's status and number of the invoice, or null when it has no such invoice. */
    invoice(
        entityId: string,
        invoiceId: string,
        path?: string,
    ): Promise<{ status: string; number: string | null } | null>;
    appendSentCopy: typeof appendSentCopy;
    loadPdf?: SendInvoiceEmailDeps['loadPdf'];
}

const PORTS: RecurringMailPorts = {
    sender: { verify: verifyAccount, send: sendMessage },
    // A missing or locked keyring reads as "no password": the caller turns that into a clear message.
    password: (entityId) =>
        secretStore()?.get({ service: MAIL_PASSWORD_SERVICE, attribute: 'entity', id: entityId }) ?? null,
    invoice: getOutgoingInvoice,
    appendSentCopy,
};

/**
 * Send the mail of a schedule's most recently issued invoice.
 *
 * Throws, and sends nothing, when the account or its password is missing, when no recipient is known,
 * when the text holds placeholders nothing fills, or when the invoice is not an issued one.
 */
export async function sendRecurringInvoiceMail(
    request: RecurringMailRequest,
    path?: string,
    ports: RecurringMailPorts = PORTS,
): Promise<RecurringMailSendResult> {
    const { schedule, last, setup, draft } = recurringMail(request.id, path, request.templateId);
    if (draft.unknownPlaceholders.length) {
        throw new Error(
            fmt(_('Not ready to send: unknown placeholders {list}. Fix the template.'), {
                list: draft.unknownPlaceholders.map((p) => `{${p}}`).join(', '),
            }),
        );
    }
    const recipient = (draft.to ?? '').trim();
    if (!recipient) throw new Error(_('The schedule has no e-mail address for the customer.'));
    if (request.to.trim() !== recipient || request.digest !== draft.digest) {
        throw new Error(_('The mail is not the one that was previewed any more. Look at the preview again.'));
    }
    const account = setup.account;
    if (!account) throw new Error(_('The sending account is not set up.'));
    const password = ports.password(schedule.entityId);
    if (!password) throw new Error(_('There is no password for the sending account in the keyring.'));
    if (!last.providerId) {
        throw new Error(_('The schedule does not know which invoice in the back-end it issued, so there is no PDF.'));
    }
    await requireIssued(ports, schedule.entityId, last.providerId, last.number ?? null, path);

    const ref = { entityId: schedule.entityId, invoiceId: last.providerId, invoiceNumber: last.number ?? null };
    const deps = defaultInvoiceMailDeps(ref, ports.sender, path);
    const result = await sendInvoiceEmail(
        {
            ...ref,
            from: account.from,
            to: [recipient],
            subject: draft.subject,
            text: draft.body,
            account: smtpAccountFor(account, password),
        },
        { confirm: true },
        {
            ...deps,
            ...(ports.loadPdf ? { loadPdf: ports.loadPdf } : {}),
            appendSentCopy: (message) =>
                ports.appendSentCopy({ connector: gioMailConnector, account, password, message }),
        },
    );
    if (result.status !== 'sent') throw new Error(_('The mail did not go out.'));
    return {
        scheduleId: request.id,
        to: recipient,
        subject: result.preview.subject,
        attachment: result.preview.attachment.filename,
        messageId: result.log.messageId,
        sentAt: result.log.sentAt,
        accepted: result.log.sentTo,
        rejected: result.rejected,
        ...(result.logError ? { logError: result.logError } : {}),
        ...(result.sentCopyWarning ? { sentCopyWarning: result.sentCopyWarning } : {}),
    };
}

/**
 * Refuse a draft, a cancelled invoice and one whose number the schedule has not caught up with: a
 * schedule records its invoice when the DRAFT is made, so "last invoice" alone does not say it was issued.
 */
async function requireIssued(
    ports: RecurringMailPorts,
    entityId: string,
    invoiceId: string,
    number: string | null,
    path?: string,
): Promise<void> {
    const invoice = await ports.invoice(entityId, invoiceId, path);
    if (!invoice) throw new Error(_('The back-end does not know this invoice.'));
    const status = normalizeInvoiceStatus(invoice.status);
    if (status === 'draft') throw new Error(_('The invoice is still a draft. Finalize it before it is mailed.'));
    if (status === 'cancelled') throw new Error(_('The invoice is cancelled and is not mailed.'));
    if (invoice.number && invoice.number !== number) {
        throw new Error(
            fmt(
                _(
                    'The schedule still names invoice {old}, the back-end names it {new}. Reconcile the recurring invoices first.',
                ),
                { old: number ?? '—', new: invoice.number },
            ),
        );
    }
}
