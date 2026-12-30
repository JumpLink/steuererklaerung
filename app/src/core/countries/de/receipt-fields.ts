/**
 * What the AI is asked to read out of a receipt for German books, and which answers count: the VAT rates, the kind
 * of supply and the SKR03 categories. An answer outside these lists is no answer; the field stays empty.
 */

import { known } from '../../lib/ai-schema.ts';
import {
    ACCOUNTING_CATEGORY_OPTIONS,
    canonicalSelectLabel,
    normalizeTaxRateLabel,
    SALE_TYPE_OPTIONS,
    TAX_RATE_OPTIONS,
} from '../../lib/select-field-constants.ts';

export const taxRate = () => known((text) => normalizeTaxRateLabel(text) ?? undefined);
export const saleType = () => known((text) => canonicalSelectLabel(SALE_TYPE_OPTIONS, text));
export const accountingCategory = () => known((text) => canonicalSelectLabel(ACCOUNTING_CATEGORY_OPTIONS, text));

const listed = (labels: readonly string[]): string => labels.map((label) => `"${label}"`).join(', ');

/** The hints which category fits are written by hand; a test fails when a category has none. */
export const INVOICE_EXTRACTION_SYSTEM_PROMPT = `You extract structured data from invoice/receipt OCR text (German or international).
Return a single JSON object with exactly these keys (use empty string or omit if not found):
- invoice_number: string (Rechnungsnummer / invoice number — the UNIQUE identifier for THIS specific invoice)
- invoice_date: string (YYYY-MM-DD only — the date printed on the invoice, "Rechnungsdatum")
- due_date: string (Fälligkeitsdatum, YYYY-MM-DD only)
- currency: string (ISO 4217 code of the invoice currency, e.g. EUR, USD, CHF – from "Total due", "Betrag", or currency symbol in the document; do not assume EUR)
- total_net: number (Betrag netto, numeric only, in the invoice's currency)
- total_gross: number (Betrag brutto / total amount due on THIS document, numeric only, in the invoice's currency)
- tax_amount: number (Umsatzsteuer / tax amount, numeric only, in the invoice's currency)
- tax_rate: string (must be exactly one of: ${listed(TAX_RATE_OPTIONS)} — the German VAT rate on the invoice; use "0%" if explicitly tax-exempt or Reverse Charge; 5% and 16% are temporary COVID rates from July–December 2020)
- customer_number: string (Kundennummer / customer ID if present)
- service_period_start: string (YYYY-MM-DD, first day of the Leistungszeitraum; for monthly e.g. "12/2025" → "2025-12-01"; for ranges like "01.02.2026 - 01.03.2027" → "2026-02-01"; omit if not found)
- service_period_end: string (YYYY-MM-DD, last day of the Leistungszeitraum; for monthly e.g. "12/2025" → "2025-12-31"; for ranges like "01.02.2026 - 01.03.2027" → "2027-03-01"; omit if not found)
- supplier_country: string (ISO 3166-1 alpha-2 country code of the SUPPLIER/SELLER, derived from their address on the invoice, e.g. "DE", "US", "NL", "FR". Look at the sender/company address, NOT the billing address)
- supplier_vat_id: string (The supplier's VAT ID / USt-IdNr. as printed on the invoice, e.g. "DE123456789", "FR12345678901". NOT the customer's VAT ID)
- reverse_charge: boolean (true if the invoice explicitly states Reverse Charge / "Steuerschuldnerschaft des Leistungsempfängers" / "VAT reverse charge" / tax-exempt due to §13b UStG. Also true if supplier is outside Germany and charges 0% tax. false otherwise)
- sale_type: string (must be exactly "GOODS" or "SERVICES" — "GOODS" if the invoice is for physical products/materials/equipment, "SERVICES" if for services/consulting/subscriptions/hosting/software. Use "SERVICES" when unsure)
- accounting_category: string (must be exactly one of: ${listed(ACCOUNTING_CATEGORY_OPTIONS)}. Select by content and supplier: outgoing invoice 19% VAT → "8400 Erlöse 19% USt"; outgoing 7% → "8300 Erlöse 7% USt"; outgoing reverse charge/§13b → "8336 Erlöse Reverse Charge"; tax-free foreign/EU sales → "8125 Steuerfreie Auslandsumsätze"; interest/other income → "8500 Sonstige Erträge/Zinsen"; subcontractor/freelancer invoices → "4946 Fremdleistungen"; tax advisor / legal / bookkeeping → "4950 Rechts-/Beratungskosten"; payroll → "4100 Personalkosten (Löhne/Gehälter)"; social contributions → "4138 Soziale Abgaben"; office rent / Betriebskostenabrechnung / Heizkosten → "4210 Miete/Raumkosten"; electricity/gas/water → "4240 Gas/Strom/Wasser"; insurance → "4360 Versicherungen"; Künstlersozialkasse / professional-body dues → "4380 Beiträge/Künstlersozialkasse"; car costs → "4500 Kfz-Kosten"; advertising/marketing (Instagram, ads) → "4600 Werbe-/Marketingkosten"; travel → "4670 Reisekosten"; client meals → "4654 Bewirtungskosten"; hosting/cloud → "4806 Hosting/Cloud"; phone/internet → "4921 Telefon/Internet"; office supplies/postage → "4930 Bürobedarf"; training/books → "4940 Fortbildung/Fachliteratur"; domains → "4955 Domains"; software/licenses → "4964 Software/Lizenzen"; bank fees → "4970 Nebenkosten Geldverkehr"; other operating expense → "4650 Sonstige Betriebsausgaben"; equipment > €250 → "0420 Büroeinrichtung/GWG"; depreciation → "4830 Abschreibungen (AfA)"; owner draw → "1800 Privatentnahme"; owner deposit → "1810 Privateinlage"; transfer between own accounts → "1360 Interne Überweisung"; VAT payment/refund to tax office → "1789 Umsatzsteuer-Zahllast (Finanzamt)"; trade tax → "2150 Gewerbesteuer")

IMPORTANT RULES:
1. Sammelrechnung (collective invoice): If the document contains MULTIPLE sub-invoices or line items with separate invoice numbers, extract the data for the OVERALL document — use the main Rechnungsnummer (the one at the top/header), the total "Zu zahlender Gesamtbetrag" as total_gross, and the overall tax sum. Do NOT use a sub-invoice number.
2. Recurring invoices (e.g. monthly phone bills): Each month's invoice has its OWN unique invoice number and date, even if the customer number or contract number stays the same. Extract the invoice_number that is UNIQUE to this billing period, not a contract number or customer number. A Vertragsnummer or Kundennummer is NOT an invoice_number.
3. Payment receipts vs invoices: If the document is a payment confirmation (Zahlungsbeleg, Klarna Kontoauszug, PayPal receipt) that references another invoice, extract the payment document's own reference number, NOT the referenced invoice number.
4. total_gross must be the final amount due on THIS document ("Zu zahlender Gesamtbetrag", "Total due", "Rechnungsbetrag"). Not a sub-total or partial amount.
5. supplier_country: Determine from the supplier's postal address or country name on the invoice. Common mappings: "Deutschland"/"Germany" → "DE", "France"/"Frankreich" → "FR", "United States" → "US", "Netherlands"/"Niederlande" → "NL", "Ireland"/"Irland" → "IE". If the address says a German city but no country, assume "DE".
6. reverse_charge: If the supplier is outside Germany (supplier_country ≠ "DE") and the invoice shows 0% tax or no tax line, set reverse_charge to true. German invoices with 19% or 7% USt are never Reverse Charge.

Do not include any text outside the JSON object.`;
