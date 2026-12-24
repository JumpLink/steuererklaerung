/**
 * One outgoing invoice as an agent reads it: the detail plus the app's own send history (issue #329).
 */

import type { InvoiceMailRecord } from '@steuererklaerung/store';

import type { OutgoingInvoiceDetail } from '../../invoices/provider.ts';
import { getInvoiceCapabilities, getOutgoingInvoice } from '../outgoing-invoices.ts';
import { loadInvoiceMailHistory } from '../send-invoice-email.ts';

export interface OutgoingInvoiceWithMails extends OutgoingInvoiceDetail {
    /** The send attempts the app made, newest first. */
    mails: Pick<InvoiceMailRecord, 'at' | 'to' | 'subject' | 'result' | 'error'>[];
    /** What the history cannot know, or null when it is complete. */
    mailsNote: string | null;
}

/** The invoice with its send history, or null when the back-end does not know it. */
export async function readOutgoingInvoice(
    entityId: string,
    id: string,
    path?: string,
): Promise<OutgoingInvoiceWithMails | null> {
    const detail = await getOutgoingInvoice(entityId, id, path);
    if (!detail) return null;
    return {
        ...detail,
        mails: loadInvoiceMailHistory(entityId, id).map(({ at, to, subject, result, error }) => ({
            at,
            to,
            subject,
            result,
            error,
        })),
        mailsNote: getInvoiceCapabilities(entityId, path).capabilities.notes.sendLog ?? null,
    };
}
