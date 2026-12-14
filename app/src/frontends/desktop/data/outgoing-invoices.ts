/**
 * Outgoing invoices data — the writes the desktop performs on the invoices it bills with.
 *
 * Every write goes through the command layer (`runAction`), so the desktop's invoice writes
 * appear in the journal under the same canonical names as the CLI's and the MCP server's will.
 * The core actions stay where they are — this module only names them and binds the entity.
 */

import { runAction } from '../../../core/commands/catalog/run.ts';
import type { OutgoingInvoiceSummary } from '../../../core/presenters/rechnungen.ts';

/** The invoice's project assignment — the ledger write. */
export async function setInvoiceProject(
    entityId: string,
    invoiceId: string,
    projectId: string,
    decidedBy?: string | null,
): Promise<unknown> {
    return runAction(
        'set_invoice_project',
        { entityId, invoiceId, projectId, decidedBy: decidedBy ?? null },
        { origin: 'desktop' },
    );
}

/** Take back the invoice's project assignment. */
export async function clearInvoiceProject(
    entityId: string,
    invoiceId: string,
    decidedBy?: string | null,
): Promise<boolean> {
    const answer = (await runAction(
        'clear_invoice_project',
        { entityId, invoiceId, decidedBy: decidedBy ?? null },
        { origin: 'desktop' },
    )) as { changed?: boolean } | null;
    return answer?.changed === true;
}

/** Festschreiben: the number, the freeze, the rendering, the archiving. */
export async function finalizeInvoice(entityId: string, id: string): Promise<OutgoingInvoiceSummary> {
    return (await runAction(
        'finalize_outgoing_invoice',
        { entityId, id },
        { origin: 'desktop' },
    )) as OutgoingInvoiceSummary;
}

/** Delete a DRAFT invoice. */
export async function deleteInvoiceDraft(entityId: string, id: string): Promise<void> {
    await runAction('delete_outgoing_invoice_draft', { entityId, id }, { origin: 'desktop' });
}

/** Mark an open invoice paid. */
export async function markInvoicePaid(
    entityId: string,
    id: string,
    opts: { txId?: string; paidAt?: string } = {},
): Promise<OutgoingInvoiceSummary> {
    return (await runAction(
        'mark_outgoing_invoice_paid',
        { entityId, id, txId: opts.txId, paidAt: opts.paidAt },
        { origin: 'desktop' },
    )) as OutgoingInvoiceSummary;
}

/** Cancel an invoice by booking a storno counter-invoice. */
export async function cancelInvoice(
    entityId: string,
    id: string,
    opts: { reason?: string } = {},
): Promise<{ storno: OutgoingInvoiceSummary; original: OutgoingInvoiceSummary }> {
    return (await runAction(
        'cancel_outgoing_invoice',
        { entityId, id, reason: opts.reason },
        { origin: 'desktop' },
    )) as { storno: OutgoingInvoiceSummary; original: OutgoingInvoiceSummary };
}
