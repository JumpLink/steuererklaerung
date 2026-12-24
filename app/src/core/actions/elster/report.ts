/**
 * USt-VA report generation and formatting, extracted from commands/elster.ts.
 * Fetches Qonto transactions for comparison and formats the report output.
 */

import { getDefaultBankAccountId, listTransactions } from '../../clients/qonto/index.ts';
import type { Transaction } from '../../clients/qonto/types.ts';
import type { ElsterPeriod } from '../../config/index.ts';
import type { UstvaAggregateWithDetails } from '../../elster/index.ts';
import { validateUstvaDetails, type UstvaDetailsValidationResult } from './validate.ts';

/** Qonto tx amount in EUR (API may return amount or amount_cents). */
function qontoAmountEur(tx: Transaction): number {
    const withAmount = tx as Transaction & { amount?: number };
    if (typeof withAmount.amount === 'number') return withAmount.amount;
    return (tx.amount_cents ?? 0) / 100;
}

/** Qonto tx VAT in EUR if present. */
function qontoVatEur(tx: Transaction): number | null {
    const withVat = tx as Transaction & { vat_amount?: number; vat_amount_cents?: number };
    if (typeof withVat.vat_amount === 'number') return withVat.vat_amount;
    if (typeof withVat.vat_amount_cents === 'number') return withVat.vat_amount_cents / 100;
    return null;
}

function qontoLabel(tx: Transaction): string {
    const withLabel = tx as Transaction & { label?: string };
    return withLabel.label ?? tx.note ?? '—';
}

export function formatReportPeriod(period: ElsterPeriod): string {
    if (period.quarter != null) return `Q${period.quarter}/${period.year}`;
    if (period.month != null) return `${String(period.month).padStart(2, '0')}/${period.year}`;
    return String(period.year);
}

export async function fetchQontoTransactionsForPeriod(
    dateFrom: string,
    dateTo: string,
): Promise<{ credits: Transaction[]; debits: Transaction[] } | null> {
    const bankAccountId = getDefaultBankAccountId();
    if (!bankAccountId) return null;
    const settledFrom = `${dateFrom}T00:00:00.000Z`;
    const settledTo = `${dateTo}T23:59:59.999Z`;
    const all = await listTransactions({
        bankAccountId,
        settled_at_from: settledFrom,
        settled_at_to: settledTo,
    });
    const credits = all.filter((t) => t.side === 'credit');
    const debits = all.filter((t) => t.side === 'debit');
    return { credits, debits };
}

export interface UstvaReportJsonOutput {
    aggregate: UstvaAggregateWithDetails['aggregate'];
    outgoing: UstvaAggregateWithDetails['outgoing'];
    incoming: UstvaAggregateWithDetails['incoming'];
    dateFrom: string;
    dateTo: string;
    validation: UstvaDetailsValidationResult;
    qonto: {
        credits: Array<{ settled_at: string | null; amount: number; vat_amount: number | null; label: string }>;
        debits: Array<{ settled_at: string | null; amount: number; vat_amount: number | null; label: string }>;
    } | null;
}

export async function buildReportJson(result: UstvaAggregateWithDetails): Promise<UstvaReportJsonOutput> {
    const validation = validateUstvaDetails(result);
    const qonto = await fetchQontoTransactionsForPeriod(result.dateFrom, result.dateTo);
    return {
        ...result,
        validation,
        qonto: qonto
            ? {
                  credits: qonto.credits.map((t) => ({
                      settled_at: t.settled_at ?? t.emitted_at,
                      amount: qontoAmountEur(t),
                      vat_amount: qontoVatEur(t),
                      label: qontoLabel(t),
                  })),
                  debits: qonto.debits.map((t) => ({
                      settled_at: t.settled_at ?? t.emitted_at,
                      amount: qontoAmountEur(t),
                      vat_amount: qontoVatEur(t),
                      label: qontoLabel(t),
                  })),
              }
            : null,
    };
}
