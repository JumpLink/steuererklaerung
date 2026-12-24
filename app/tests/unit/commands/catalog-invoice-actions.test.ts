/**
 * The invoice actions that were hand-written MCP tools (issue #304, step 2c, PR 5). Deleting the
 * tools must lose no guard: every write keeps the effects and the annotations its tool had, the
 * reads stay reads, and the cancellation keeps the person's decision (ADR 0008).
 */
import { describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import { catalogToolTier } from '../../../src/core/actions/assistant/write-tiers.ts';
import { registerCatalogToolTiersForAllGroups } from '../../../src/frontends/mcp/catalog-registry.ts';

/** A CII e-invoice with `count` positions — invented, no real data. */
function ciiWithLines(count: number): string {
    const lines = Array.from(
        { length: count },
        (
            _,
            i,
        ) => `<ram:IncludedSupplyChainTradeLineItem><ram:AssociatedDocumentLineDocument><ram:LineID>${i + 1}</ram:LineID></ram:AssociatedDocumentLineDocument>
        <ram:SpecifiedTradeProduct><ram:Name>Beratung ${i + 1}</ram:Name></ram:SpecifiedTradeProduct>
        <ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>100.00</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement>
        <ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="C62">1.00</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>
        <ram:SpecifiedLineTradeSettlement><ram:ApplicableTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>19.00</ram:RateApplicablePercent></ram:ApplicableTradeTax>
          <ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>100.00</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement>
      </ram:IncludedSupplyChainTradeLineItem>`,
    ).join('');
    return `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
  <rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>urn:cen.eu:en16931:2017</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument><ram:ID>ZF-2026-5</ram:ID><ram:TypeCode>380</ram:TypeCode><ram:IssueDateTime><udt:DateTimeString format="102">20260510</udt:DateTimeString></ram:IssueDateTime></rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>${lines}
    <ram:ApplicableHeaderTradeAgreement>
      <ram:SellerTradeParty><ram:Name>Lieferant GmbH</ram:Name><ram:PostalTradeAddress><ram:CountryID>DE</ram:CountryID></ram:PostalTradeAddress><ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">DE000000000</ram:ID></ram:SpecifiedTaxRegistration></ram:SellerTradeParty>
      <ram:BuyerTradeParty><ram:Name>Kunde AG</ram:Name></ram:BuyerTradeParty>
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeDelivery/>
    <ram:ApplicableHeaderTradeSettlement>
      <ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
        <ram:TaxBasisTotalAmount>100.00</ram:TaxBasisTotalAmount><ram:TaxTotalAmount currencyID="EUR">19.00</ram:TaxTotalAmount><ram:GrandTotalAmount>119.00</ram:GrandTotalAmount><ram:DuePayableAmount>119.00</ram:DuePayableAmount>
      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`;
}

export default async () => {
    await describe('the invoice actions', async () => {
        await it('registers the tiers of the generated tools, so the facts are the real ones', async () => {
            // The tier is DERIVED from the catalog: the MCP layer hands the facts over, the core
            // decides. Registering them here is what the server does at startup.
            registerCatalogToolTiersForAllGroups();
            expect(catalogToolTier('cancel_outgoing_invoice')).toBe('approval');
        });

        await it('keeps the effects and annotations of every write the tools had', async () => {
            // The tools' annotations, verbatim: the draft (idempotent false, destructive false),
            // the project's assignment (false/true), the draft's deletion (true/true), the
            // finalization (false/false), marking paid (false/true), the cancellation
            // (false/false), the double-payment decision (false/true), the reminder (false/true).
            const writes: Record<string, { effects: string; idempotent: boolean; destructive: boolean }> = {
                save_outgoing_invoice_draft: { effects: 'external', idempotent: false, destructive: false },
                finalize_outgoing_invoice: { effects: 'external', idempotent: false, destructive: false },
                delete_outgoing_invoice_draft: { effects: 'external', idempotent: true, destructive: true },
                mark_outgoing_invoice_paid: { effects: 'external', idempotent: true, destructive: false },
                cancel_outgoing_invoice: { effects: 'external', idempotent: false, destructive: false },
                set_invoice_project: { effects: 'external', idempotent: true, destructive: false },
                clear_invoice_project: { effects: 'external', idempotent: true, destructive: false },
                decide_duplicate_payment: { effects: 'external', idempotent: true, destructive: false },
                mark_reminder_sent: { effects: 'external', idempotent: true, destructive: false },
            };
            for (const [name, want] of Object.entries(writes)) {
                const action = CATALOG[name];
                expect(action).toBeDefined();
                expect(action.effects).toBe(want.effects);
                expect(Boolean(action.idempotent)).toBe(want.idempotent);
                expect(Boolean(action.destructive)).toBe(want.destructive);
            }
        });

        await it('keeps the reads reads, so a question never needs a write grant', async () => {
            for (const name of [
                'read_e_invoice',
                'get_invoice_capabilities',
                'list_outgoing_invoices',
                'get_outgoing_invoice',
                'suggest_paid_invoices',
                'list_duplicate_payments',
                'get_invoice_project',
                'list_receivables',
                'get_invoices_overview',
            ]) {
                expect(CATALOG[name].effects).toBe('read');
            }
        });

        await it('lets the writes run on their own, as the tools did (reported in the PR)', async () => {
            for (const name of [
                'save_outgoing_invoice_draft',
                'delete_outgoing_invoice_draft',
                'mark_outgoing_invoice_paid',
                'set_invoice_project',
                'clear_invoice_project',
                'decide_duplicate_payment',
                'mark_reminder_sent',
            ]) {
                expect(catalogToolTier(name)).toBe('autonomous');
            }
        });

        await it("keeps the cancellation behind the person's decision", async () => {
            // ADR 0008: the cancellation books a Storno in the business's name. The tool was in
            // the APPROVAL tier; the action carries the flag itself, so the tier is the same.
            expect(CATALOG['cancel_outgoing_invoice'].approval).toBe(true);
            expect(catalogToolTier('cancel_outgoing_invoice')).toBe('approval');
        });

        await it("keeps the finalizing behind the person's decision", async () => {
            // Owner decision in step 2c: a finalized invoice has its number and is legally issued,
            // like `finalize_qonto_invoice`.
            expect(CATALOG['finalize_outgoing_invoice'].approval).toBe(true);
            expect(CATALOG['finalize_outgoing_invoice'].approvalReason?.length ?? 0).toBeGreaterThan(0);
            expect(catalogToolTier('finalize_outgoing_invoice')).toBe('approval');
        });

        await it('cuts the e-invoice at 50 lines and says so', async () => {
            // The answer the tool gave: a long invoice must not flood the model's context.
            const dir = mkdtempSync(join(tmpdir(), 'e-invoice-agent-'));
            try {
                const path = join(dir, 'rechnung.xml');
                writeFileSync(path, ciiWithLines(60));
                const reading = (await CATALOG['read_e_invoice'].run({ path })) as {
                    invoice: { lines: unknown[] } | null;
                    linesTruncated: boolean;
                };
                expect(reading.invoice?.lines.length).toBe(50);
                expect(reading.linesTruncated).toBe(true);
            } finally {
                rmSync(dir, { recursive: true, force: true });
            }
        });

        await it('says nothing was cut when the invoice fits', async () => {
            const dir = mkdtempSync(join(tmpdir(), 'e-invoice-agent-'));
            try {
                const path = join(dir, 'rechnung.xml');
                writeFileSync(path, ciiWithLines(3));
                const reading = (await CATALOG['read_e_invoice'].run({ path })) as {
                    invoice: { lines: unknown[] } | null;
                    linesTruncated: boolean;
                };
                expect(reading.invoice?.lines.length).toBe(3);
                expect(reading.linesTruncated).toBe(false);
            } finally {
                rmSync(dir, { recursive: true, force: true });
            }
        });

        await it('refuses a file that is not an invoice', async () => {
            const dir = mkdtempSync(join(tmpdir(), 'e-invoice-agent-'));
            try {
                const path = join(dir, 'noten.txt');
                writeFileSync(path, 'keine Rechnung');
                let message = '';
                try {
                    await CATALOG['read_e_invoice'].run({ path });
                } catch (e) {
                    message = String(e);
                }
                expect(message).toContain('.xml');
            } finally {
                rmSync(dir, { recursive: true, force: true });
            }
        });

        await it('answers with the keys the tools answered with', async () => {
            // The answer shapes are what an agent's own prompt expects; a rename may not change
            // them. These are the keys the tools returned, one per tool.
            const project = CATALOG['get_invoice_project'].run({
                entityId: 'gibt-es-nicht',
                id: 'gibt-es-nicht',
            }) as { id: string; projectId: string | null; changed: boolean };
            expect(Object.keys(project).sort()).toStrictEqual(['changed', 'id', 'projectId']);

            // The deletion answers with the id of the deleted draft — the key the tool used. The
            // draft does not exist, so the write refuses; that is the same refusal as before.
            let refused = false;
            try {
                await CATALOG['delete_outgoing_invoice_draft'].run({
                    entityId: 'gibt-es-nicht',
                    id: 'gibt-es-nicht',
                });
            } catch {
                refused = true;
            }
            expect(refused).toBe(true);
        });
    });
};
