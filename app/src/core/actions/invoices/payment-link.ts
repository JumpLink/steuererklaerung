/**
 * Which bank credit settled an invoice, for a back-end that cannot say so itself.
 *
 * Qonto's API marks an invoice paid but has no field for the transaction, so the app keeps that link in
 * its ledger (`invoice_payments`). One credit may settle several invoices: each is linked on its own.
 */

import {
    getInvoicePayment,
    ledgerDbExists,
    listInvoicePayments,
    searchAccountKeys,
    setInvoicePayment,
    type UnifiedTransaction,
} from '@steuererklaerung/store';

import { _, fmt } from '../../lib/i18n.ts';
import { withLedger } from '../ledger-scope.ts';

/** The credit with this id on one of the given accounts. Throws when it is missing or not money in. */
export function requireCredit(accountKeys: string[], txId: string): UnifiedTransaction {
    const tx = searchAccountKeys(accountKeys).find((t) => t.id === txId);
    if (!tx) throw new Error(fmt(_('There is no transaction {id} on the accounts of this entity.'), { id: txId }));
    if (!(tx.amount > 0)) throw new Error(fmt(_('Transaction {id} is not a payment received.'), { id: txId }));
    return tx;
}

/** Remember which credit settled the invoice; an earlier link is replaced. */
export function linkInvoicePayment(entityId: string, invoiceId: string, txId: string): void {
    withLedger((db) => setInvoicePayment(db, entityId, invoiceId, txId, new Date().toISOString()));
}

/** The credit linked to one invoice, or null. READ-ONLY: no ledger yet means no link. */
export function linkedPayment(entityId: string, invoiceId: string): string | null {
    if (!ledgerDbExists()) return null;
    return withLedger((db) => getInvoicePayment(db, entityId, invoiceId));
}

/** Every link of the entity: invoice id → transaction id. READ-ONLY. */
export function linkedPayments(entityId: string): Map<string, string> {
    if (!ledgerDbExists()) return new Map();
    return new Map(withLedger((db) => listInvoicePayments(db, entityId)).map((r) => [r.invoiceId, r.txId]));
}
