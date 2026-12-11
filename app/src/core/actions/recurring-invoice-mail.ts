/**
 * Send the invoice mail of a recurring schedule — the write behind the CLI's
 * `steuer invoices recurring email` and behind the catalog's `send_recurring_invoice_email`.
 *
 * The CLI command only PRINTS the draft; this module is the half that actually goes out. The two
 * are deliberately apart: the draft may be read by anyone, the send is a mail in the business's
 * name to a customer, so it needs the person's approval (ADR 0008).
 *
 * Everything the mail needs comes from the entity's own setup — the sending account, the
 * recipient, the wording. The caller names the SCHEDULE and nothing else: an agent that may pick
 * the recipient or the wording would send the business's mail to an address of its choosing.
 *
 * The password lives in the OS keyring, never in the manifest and never in the command's input
 * (see `core/secrets/store.ts`). The SMTP library is the core's own (`@curlew/smtp`), so this
 * module does not need a frontend to inject a sender.
 */

import { sendMessage } from '@curlew/smtp';

import { shiftDate } from '@steuererklaerung/shared';

import { findEntity, getRecurringInvoice, loadEntityInvoicing, loadManifest } from '../config/index.ts';
import { computeItemTotals } from '../invoices/recurring.ts';
import { smtpAccountFor } from '../mail/mail-sender.ts';
import { secretStore } from '../secrets/store.ts';
import { _, fmt } from '../lib/i18n.ts';
import { draftInvoiceMail, mailSetupFor } from './send-invoice-email.ts';
import { issuerNameFor } from './recurring-invoices.ts';

/** The keyring entry of an entity's mail password — the same shape the desktop uses. */
const MAIL_PASSWORD_SERVICE = 'eu.jumplink.Steuererklaerung.MailPassword';

/** What the send produced. */
export interface RecurringMailSendResult {
    /** The schedule the mail went out for. */
    scheduleId: string;
    /** The recipient it went to. */
    to: string;
    /** The subject it went out with. */
    subject: string;
    /** The message id the server returned. */
    messageId: string;
    /** When it went out. */
    sentAt: string;
    /** The recipients the server accepted. */
    accepted: string[];
    /** The recipients the server refused. */
    rejected: string[];
}

/**
 * The password of an entity's sending account, from the OS keyring.
 *
 * A missing or locked keyring reads as "no password" — never as an error: the caller turns that
 * into a clear message ("the account is not set up"), which is more useful than a stack trace.
 */
function mailPassword(entityId: string): string | null {
    const store = secretStore();
    if (!store) return null;
    const stored = store.get({ service: MAIL_PASSWORD_SERVICE, attribute: 'entity', id: entityId });
    return stored ?? null;
}

/**
 * Send the mail of a schedule's most recently issued invoice.
 *
 * The subject, the text, the recipient and the sending account all come from the entity's own
 * setup; only the schedule is named by the caller. Throws when the account is not set up, when
 * the password is missing, when no recipient is known or when the text still holds placeholders
 * nothing fills — a mail with `{betrag}` in it is not worth sending.
 */
export async function sendRecurringInvoiceMail(
    id: string,
    path?: string,
    templateId?: string,
): Promise<RecurringMailSendResult> {
    const inv = getRecurringInvoice(id, path);
    const last = inv.lastInvoice;
    if (!last) {
        throw new Error(
            fmt(
                _('There is no issued invoice for “{id}” yet. Create one first: steuer invoices recurring create {id}'),
                {
                    id,
                },
            ),
        );
    }
    const entityName = findEntity(loadManifest(path), inv.entityId)?.name ?? inv.entityId;
    const setup = mailSetupFor(inv.entityId, inv, null, issuerNameFor(inv.entityId, path) ?? entityName, path);
    const termDays = inv.paymentTermsDays ?? loadEntityInvoicing(inv.entityId, path).paymentTermsDays ?? 15;
    const totals = computeItemTotals(inv.items);
    const chosen = templateId ?? setup.templateId;
    const draft = draftInvoiceMail(
        setup,
        {
            number: last.number ?? '',
            total: totals.gross,
            net: totals.net,
            issueDate: last.issueDate,
            period: last.period ?? null,
            dueDate: shiftDate(last.issueDate, termDays),
            url: last.url,
        },
        chosen,
    );
    // The same gate the CLI applies before it prints the draft: placeholders nothing fills would
    // go out to the customer as literal `{betrag}`.
    if (draft.unknown.length) {
        throw new Error(
            fmt(_('Not ready to send: unknown placeholders {list}. Fix the template.'), {
                list: draft.unknown.map((p) => `{${p}}`).join(', '),
            }),
        );
    }
    const recipient = (setup.recipient || '').trim();
    if (!recipient) {
        throw new Error(_('The schedule has no e-mail address for the customer.'));
    }
    const account = setup.account;
    if (!account) {
        throw new Error(_('The sending account is not set up.'));
    }
    const password = mailPassword(inv.entityId);
    if (!password) {
        throw new Error(_('There is no password for the sending account in the keyring.'));
    }

    const smtp = smtpAccountFor(account, password);
    const sent = await sendMessage(smtp, {
        from: account.from,
        to: [recipient],
        subject: draft.subject,
        text: draft.text,
    });
    return {
        scheduleId: id,
        to: recipient,
        subject: draft.subject,
        messageId: sent.messageId,
        sentAt: new Date().toISOString(),
        accepted: sent.accepted,
        rejected: sent.rejected,
    };
}
