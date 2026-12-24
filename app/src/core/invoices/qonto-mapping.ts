/**
 * Qonto's client invoice in the app's words, and the credit note that cancels one. Pure: no network,
 * no ledger. The payment link is not part of the detail here, because Qonto does not know it (see
 * `core/actions/outgoing-invoices.ts`).
 */

import type {
    ClientInvoice,
    ClientInvoiceItem,
    CreateCreditNoteBody,
    CreditNote,
    QontoDiscount,
} from '../clients/qonto/types.ts';
import { _, fmt } from '../lib/i18n.ts';
import type { OutgoingInvoiceDetail, OutgoingInvoiceItemView, OutgoingInvoiceSummary } from './provider.ts';

/** Qonto's limit for the reason printed on a credit note. */
export const MAX_CREDIT_NOTE_REASON_LENGTH = 500;

/** Parse a Qonto money string ("128.52") into a number, or null if absent/invalid. */
function parseMoney(value: string | undefined): number | null {
    if (value == null) return null;
    const n = Number.parseFloat(value);
    return Number.isFinite(n) ? n : null;
}

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/** Display name from the invoice's embedded client (company name, else "First Last"). */
function invoiceClientName(client: ClientInvoice['client']): string | null {
    if (!client) return null;
    if (client.name?.trim()) return client.name.trim();
    const full = [client.first_name, client.last_name].filter(Boolean).join(' ').trim();
    return full || null;
}

/** One Qonto client invoice as the provider-neutral summary. */
export function qontoSummary(inv: ClientInvoice): OutgoingInvoiceSummary {
    return {
        id: inv.id,
        number: inv.number ?? null,
        status: inv.status ?? 'draft',
        // The list endpoint embeds the full client object (no flat client_id) — read both.
        clientId: inv.client?.id ?? inv.client_id ?? null,
        customerName: invoiceClientName(inv.client),
        issueDate: inv.issue_date ?? null,
        dueDate: inv.due_date ?? null,
        total: parseMoney(inv.total_amount?.value),
        currency: inv.total_amount?.currency ?? inv.currency ?? null,
        url: inv.invoice_url ?? null,
        performanceStart: inv.performance_start_date ?? null,
        performanceEnd: inv.performance_end_date ?? null,
        paidOn: inv.paid_at?.slice(0, 10) ?? null,
        provider: 'qonto',
    };
}

/** What is left of an amount after a discount. */
function discounted(amount: number, discount: QontoDiscount | null | undefined): number {
    const value = Number(discount?.value ?? 0);
    if (!Number.isFinite(value) || value === 0) return amount;
    return discount?.type === 'percentage' ? amount * (1 - value) : amount - value;
}

function itemView(item: ClientInvoiceItem): OutgoingInvoiceItemView {
    return {
        title: item.title,
        description: item.description ?? null,
        quantity: Number(item.quantity),
        unit: item.unit ?? null,
        unitPrice: Number(item.unit_price.value),
        vatRate: Number(item.vat_rate),
        net: round2(discounted(Number(item.quantity) * Number(item.unit_price.value), item.discount)),
    };
}

/**
 * The amounts per VAT rate, always after the invoice's own discount. With one rate Qonto's sums are
 * used as they are; with several, a percentage applies to each rate alike, and a fixed discount cannot
 * be split, so the rates are then shown before it.
 */
function amountsByRate(inv: ClientInvoice, items: OutgoingInvoiceItemView[], net: number, vat: number) {
    const rates = new Map<number, number>();
    for (const it of items) rates.set(it.vatRate, (rates.get(it.vatRate) ?? 0) + it.net);
    if (rates.size === 1) return [{ rate: [...rates.keys()][0], net, vat }];
    const share = inv.discount?.type === 'percentage' ? inv.discount : null;
    return [...rates].map(([rate, sum]) => {
        const after = discounted(sum, share);
        return { rate, net: round2(after), vat: round2(after * rate) };
    });
}

/** One Qonto client invoice in full. */
export function qontoDetail(inv: ClientInvoice): OutgoingInvoiceDetail {
    const summary = qontoSummary(inv);
    const items = (inv.items ?? []).map(itemView);
    const gross = summary.total ?? 0;
    const vat = parseMoney(inv.vat_amount?.value) ?? 0;
    const net = round2(gross - vat);
    const address = inv.client?.billing_address;
    return {
        ...summary,
        kind: 'invoice',
        recipient: summary.customerName
            ? {
                  name: summary.customerName,
                  address: address?.street_address ?? null,
                  zip: address?.zip_code ?? null,
                  city: address?.city ?? null,
                  countryCode: address?.country_code ?? null,
                  vatNumber: inv.client?.vat_number ?? null,
                  email: inv.contact_email ?? inv.client?.email ?? null,
              }
            : null,
        contactId: null,
        items,
        totals: { net, vat, gross, byRate: amountsByRate(inv, items, net, vat) },
        performanceStart: summary.performanceStart ?? null,
        performanceEnd: summary.performanceEnd ?? null,
        iban: inv.payment_methods?.[0]?.iban ?? null,
        buyerReference: null,
        header: inv.header ?? null,
        footer: inv.footer ?? null,
        termsAndConditions: inv.terms_and_conditions ?? null,
        paidOn: summary.paidOn ?? null,
        paidTxId: null,
        cancelsId: null,
        cancelledById: inv.credit_notes_ids?.[0] ?? null,
    };
}

/** A credit note as the summary of the counter-invoice; the customer comes from the invoice. */
export function creditNoteSummary(note: CreditNote, original: OutgoingInvoiceSummary): OutgoingInvoiceSummary {
    return {
        id: note.id,
        number: note.number ?? null,
        status: 'open',
        clientId: original.clientId,
        customerName: original.customerName,
        issueDate: note.issue_date ?? null,
        dueDate: null,
        total: parseMoney(note.total_amount?.value),
        currency: note.total_amount?.currency ?? note.currency ?? original.currency,
        url: note.credit_note_url ?? null,
        provider: 'qonto',
    };
}

const isZero = (value: string | null | undefined): boolean => Number(value ?? 0) === 0;

/**
 * Whether the invoice carries something the app cannot mirror into a credit note: Qonto documents the
 * negative sign for quantities only, not for a fixed discount, and it guarantees that the items add up
 * to the total for `standard` invoices only.
 */
function hasUnmirrored(inv: ClientInvoice): boolean {
    const fixedDiscount = [inv.discount, ...(inv.items ?? []).map((i) => i.discount)].some(
        (d) => !isZero(d?.value) && d?.type !== 'percentage',
    );
    const special = inv.invoice_type != null && inv.invoice_type !== 'standard';
    return fixedDiscount || special || !!inv.welfare_fund || !!inv.withholding_tax || !isZero(inv.stamp_duty_amount);
}

/** The discount as the API takes it; its answer adds the amount, which the request does not know. */
function discountBody(discount: QontoDiscount | null | undefined): { discount?: QontoDiscount } {
    if (!discount || isZero(discount.value)) return {};
    return { discount: { type: discount.type, value: discount.value } };
}

/**
 * Why the invoice cannot be cancelled with a credit note, as a sentence, or null when it can. The
 * check for an existing credit note also stops a second one after an answer that got lost.
 */
export function creditNoteProblem(inv: ClientInvoice): string | null {
    const number = inv.number ?? inv.id;
    if (inv.credit_notes_ids?.length) return fmt(_('Invoice {number} already has a credit note in Qonto.'), { number });
    switch (inv.status) {
        case 'unpaid':
            break;
        case 'draft':
            return _('A draft is not cancelled but deleted: it has no legal effect yet.');
        case 'canceled':
            return fmt(_('Invoice {number} is already cancelled.'), { number });
        default:
            return fmt(
                _(
                    'Invoice {number} is paid. The app only cancels open Qonto invoices; book the credit note in Qonto, where you also decide about the refund.',
                ),
                { number },
            );
    }
    if (inv.payment_methods?.some((m) => m.type === 'direct_debit'))
        return fmt(
            _(
                'Qonto collects invoice {number} by direct debit, which a credit note does not stop. Cancel it in Qonto.',
            ),
            { number },
        );
    if (!inv.items?.length || !inv.total_amount)
        return fmt(_('Qonto did not return the line items of invoice {number}.'), { number });
    if (hasUnmirrored(inv))
        return fmt(
            _(
                'Invoice {number} is a deposit or partial invoice, or has a fixed discount or deduction. The app cannot mirror that exactly, so cancel it in Qonto.',
            ),
            { number },
        );
    return null;
}

/** "2" → "-2", "-2" → "2"; as text, so no digit is lost. */
const negated = (quantity: string): string => (quantity.startsWith('-') ? quantity.slice(1) : `-${quantity}`);

/** The credit note over the whole invoice. Throws when {@link creditNoteProblem} has something to say. */
export function buildCancellation(
    inv: ClientInvoice,
    opts: { issueDate: string; reason?: string },
): CreateCreditNoteBody {
    const problem = creditNoteProblem(inv);
    if (problem) throw new Error(problem);
    // Printed for the customer, so it is German like the rest of the document, whatever the app speaks.
    const reason = opts.reason?.trim() || `Storno der Rechnung ${inv.number ?? inv.id}`;
    if (reason.length > MAX_CREDIT_NOTE_REASON_LENGTH)
        throw new Error(
            fmt(_('The reason may have at most {max} characters.'), { max: MAX_CREDIT_NOTE_REASON_LENGTH }),
        );
    return {
        invoice_id: inv.id,
        issue_date: opts.issueDate,
        currency: inv.total_amount?.currency ?? inv.currency ?? 'EUR',
        reason,
        items: (inv.items ?? []).map((it) => ({
            title: it.title,
            ...(it.description ? { description: it.description } : {}),
            quantity: negated(it.quantity),
            ...(it.unit ? { unit: it.unit } : {}),
            unit_price: { value: it.unit_price.value, currency: it.unit_price.currency },
            vat_rate: it.vat_rate,
            ...discountBody(it.discount),
            ...(it.vat_exemption_reason ? { vat_exemption_reason: it.vat_exemption_reason } : {}),
        })),
        ...discountBody(inv.discount),
    };
}
