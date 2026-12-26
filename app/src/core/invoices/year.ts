/** Which invoices belong to the year a list shows. */

import type { OutgoingInvoiceSummary } from './provider.ts';
import { displayInvoiceStatus } from './status.ts';

/**
 * The invoices a tax-year view shows. Paid and cancelled invoices belong to the year they were
 * issued in; everything still unpaid (draft, open, overdue) is shown whatever its year, because a
 * receivable does not stop being one on 1 January — and the Offen/Überfällig tiles stay in step
 * with the list. A paid/cancelled invoice without any date is kept rather than silently dropped.
 */
export function selectInvoicesForYear(
    list: OutgoingInvoiceSummary[],
    year: number,
    today: string,
): OutgoingInvoiceSummary[] {
    return list.filter((inv) => {
        const status = displayInvoiceStatus(inv.status, inv.dueDate, today);
        if (status !== 'paid' && status !== 'cancelled') return true;
        const date = inv.issueDate ?? inv.dueDate;
        return !date || date.startsWith(`${year}-`);
    });
}
