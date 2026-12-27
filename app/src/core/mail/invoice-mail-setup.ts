/**
 * What an invoice mail starts from, and the draft made of it. Where the values come from, and the sending, is
 * `actions/send-invoice-email.ts`.
 */

import type { InvoiceMailRecord } from '@steuererklaerung/store';

import type { MailAccountConfig } from '../config/index.ts';
import type { MailTemplate } from '../config/schema/mail.ts';
import type { Formality } from '../invoices/header-template.ts';
import { buildInvoiceMail, type InvoiceMailContext, type InvoiceMailDraft } from './invoice-mail.ts';

/** What the dialog starts from; every value stays editable there. */
export interface InvoiceMailSetup {
    account: MailAccountConfig | null;
    recipient: string;
    greeting: string;
    formality: Formality;
    closing: string;
    issuerName: string;
    /** The last send of this invoice, when it has been mailed before. */
    lastSent: { sentAt: string; sentTo: string[] } | null;
    /** Every send attempt of this invoice from the ledger, newest first (failures included). */
    history: InvoiceMailRecord[];
    /** The entity's named templates; empty means only the built-in text. */
    templates: MailTemplate[];
    /** The template to start from: contract → project → entity default → built-in. */
    templateId: string;
    /** What the contract and project add to the placeholders. */
    facts: ScheduleMailFacts;
}

/** Placeholder values that come from the contract and its project rather than from the invoice. */
export interface ScheduleMailFacts {
    customerName: string;
    domains: string[];
    description: string;
    projectName: string;
    itemTitles: string[];
}

/** What distinguishes one invoice's mail from another's. */
export interface InvoiceMailFacts {
    number: string;
    total: number | null;
    dueDate: string | null;
    net?: number | null;
    issueDate?: string | null;
    period?: { start: string; end: string } | null;
    /** The invoice's public view-and-pay link; only an https URL is ever offered to a customer. */
    url?: string | null;
}

/** The placeholder values for one invoice; the draft and the send both render from this. */
export function invoiceMailContext(setup: InvoiceMailSetup, invoice: InvoiceMailFacts): InvoiceMailContext {
    return {
        number: invoice.number,
        total: invoice.total,
        net: invoice.net,
        issueDate: invoice.issueDate,
        period: invoice.period,
        dueDate: invoice.dueDate,
        customerName: setup.facts.customerName,
        domains: setup.facts.domains,
        description: setup.facts.description,
        projectName: setup.facts.projectName,
        itemTitles: setup.facts.itemTitles,
        greeting: setup.greeting,
        formality: setup.formality,
        closing: setup.closing,
        issuerName: setup.issuerName,
        paymentUrl: invoice.url && /^https:\/\//i.test(invoice.url) ? invoice.url : null,
    };
}

/** The proposed subject and text for one invoice. Both frontends draft through here. */
export function draftInvoiceMail(
    setup: InvoiceMailSetup,
    invoice: InvoiceMailFacts,
    templateId: string = setup.templateId,
): InvoiceMailDraft {
    return buildInvoiceMail(
        invoiceMailContext(setup, invoice),
        setup.templates.find((t) => t.id === templateId),
    );
}
