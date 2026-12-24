/**
 * Which bank credit settled an outgoing invoice, on the SQLite `invoice_payments` table (schema v30).
 *
 * Only for a back-end that cannot hold the link itself: Qonto's API marks an invoice paid but offers no
 * way to name the transaction. An invoice of the app's own back-end keeps the link on its own row.
 * One credit may settle several invoices, so the key is the invoice and the credit may repeat.
 *
 * Pure data layer: every mutation takes the caller's `at` and appends an `audit_log` row. Whether the
 * invoice and the transaction exist is the caller's job.
 */

import type { LedgerDatabase } from '../ledger/db.ts';
import { withTransaction } from '../ledger/db.ts';

export interface InvoicePaymentRecord {
    entityId: string;
    /** The back-end invoice id: a soft ref, no FK. */
    invoiceId: string;
    /** The unified transaction id of the credit. */
    txId: string;
    decidedAt: string;
}

interface PaymentRow {
    entity_id: string;
    invoice_id: string;
    tx_id: string;
    decided_at: string;
}

/** Every payment link of the entity, ordered by invoice id. */
export function listInvoicePayments(db: LedgerDatabase, entityId: string): InvoicePaymentRecord[] {
    const rows = db
        .prepare(`SELECT * FROM invoice_payments WHERE entity_id = ? ORDER BY invoice_id`)
        .all(entityId) as unknown as PaymentRow[];
    return rows.map((r) => ({
        entityId: r.entity_id,
        invoiceId: r.invoice_id,
        txId: r.tx_id,
        decidedAt: r.decided_at,
    }));
}

/** The credit that settled one invoice, or null. */
export function getInvoicePayment(db: LedgerDatabase, entityId: string, invoiceId: string): string | null {
    const row = db
        .prepare(`SELECT tx_id FROM invoice_payments WHERE entity_id = ? AND invoice_id = ?`)
        .get(entityId, invoiceId) as unknown as { tx_id: string } | undefined;
    return row?.tx_id ?? null;
}

/** Link the credit to the invoice, replacing an earlier link. True when something changed. */
export function setInvoicePayment(
    db: LedgerDatabase,
    entityId: string,
    invoiceId: string,
    txId: string,
    at: string,
): boolean {
    const previous = getInvoicePayment(db, entityId, invoiceId);
    if (previous === txId) return false;
    withTransaction(db, () => {
        db.prepare(
            `INSERT INTO invoice_payments (entity_id, invoice_id, tx_id, decided_at) VALUES (?, ?, ?, ?)
             ON CONFLICT(entity_id, invoice_id) DO UPDATE SET tx_id = excluded.tx_id, decided_at = excluded.decided_at`,
        ).run(entityId, invoiceId, txId, at);
        db.prepare(`INSERT INTO audit_log(at, action, detail) VALUES(?, ?, ?)`).run(
            at,
            'invoice_payment.link',
            JSON.stringify({ entityId, invoiceId, txId, previous: previous ?? undefined }),
        );
    });
    return true;
}
