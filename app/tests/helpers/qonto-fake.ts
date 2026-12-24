/**
 * An in-memory Qonto for the invoice tests: it answers `fetch`, keeps the invoices it was given and
 * records every call. Nothing leaves the process.
 */

import { vi } from '@gjsify/unit';

import type { ClientInvoice, CreditNote } from '../../src/core/clients/qonto/types.ts';

export interface FakeCall {
    method: string;
    path: string;
    body: Record<string, unknown> | null;
}

export class FakeQonto {
    readonly calls: FakeCall[] = [];
    readonly invoices = new Map<string, ClientInvoice>();
    /** Answer the next POST that ends like this with an error. */
    failOn: string | null = null;
    /** Refuse every read once something was written. */
    failReadsAfterWrite = false;

    constructor(invoices: ClientInvoice[]) {
        for (const inv of invoices) this.invoices.set(inv.id, inv);
    }

    install(): void {
        process.env.QONTO_ENV = 'production';
        process.env.QONTO_SIGN_IN = 'org-id';
        process.env.QONTO_SECRET_KEY = 'secret';
        vi.stubGlobal(
            'fetch',
            vi.fn(async (url: string, init?: { method?: string; body?: string }) => this.#answer(String(url), init)),
        );
    }

    uninstall(): void {
        vi.unstubAllGlobals();
        delete process.env.QONTO_ENV;
        delete process.env.QONTO_SIGN_IN;
        delete process.env.QONTO_SECRET_KEY;
    }

    /** The calls that change something. */
    get writes(): FakeCall[] {
        return this.calls.filter((c) => c.method !== 'GET');
    }

    #answer(url: string, init?: { method?: string; body?: string }) {
        const method = init?.method ?? 'GET';
        const path = new URL(url).pathname.replace(/^\/v2\//, '');
        const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : null;
        this.calls.push({ method, path, body });
        if (method !== 'GET' && this.failOn && path.endsWith(this.failOn)) return respond(422, { errors: [] });
        if (method === 'GET' && this.failReadsAfterWrite && this.writes.length) return respond(500, {});
        if (path === 'credit_notes') return respond(201, { credit_note: this.#credit(body ?? {}) });
        const [, id, action] = path.split('/');
        if (!id) return respond(200, { client_invoices: [...this.invoices.values()], meta: { total_pages: 1 } });
        const inv = this.invoices.get(id);
        if (!inv) return respond(404, {});
        if (method === 'DELETE') {
            this.invoices.delete(id);
            return respond(204, null);
        }
        if (action === 'send') return respond(204, null);
        if (action === 'mark_as_paid')
            this.invoices.set(id, { ...inv, status: 'paid', paid_at: `${String(body?.paid_at)}T00:00:00+01:00` });
        return respond(200, { client_invoice: this.invoices.get(id) });
    }

    /** Like Qonto: a credit note over the whole amount cancels the invoice. */
    #credit(body: Record<string, unknown>): CreditNote {
        const inv = this.invoices.get(String(body.invoice_id))!;
        const total = `-${inv.total_amount!.value}`;
        this.invoices.set(inv.id, { ...inv, status: 'canceled', credit_notes_ids: ['cn-1'] });
        return {
            id: 'cn-1',
            invoice_id: inv.id,
            number: 'GS-0001',
            issue_date: String(body.issue_date),
            total_amount: { value: total, currency: 'EUR' },
        };
    }
}

function respond(status: number, body: unknown) {
    return {
        ok: status < 400,
        status,
        statusText: '',
        headers: new Headers(),
        text: async () => (body === null ? '' : JSON.stringify(body)),
    };
}

/** An open standard invoice over 238.00 EUR; override what the test is about. */
export function qontoInvoice(over: Partial<ClientInvoice> = {}): ClientInvoice {
    return {
        id: 'inv-1',
        number: 'RE-0001',
        status: 'unpaid',
        invoice_type: 'standard',
        client: {
            id: 'client-1',
            name: 'Demo Kunde',
            email: 'kunde@example.org',
            billing_address: { street_address: 'Musterweg 1', zip_code: '27472', city: 'Cuxhaven', country_code: 'DE' },
        },
        issue_date: '2026-03-01',
        due_date: '2026-03-15',
        currency: 'EUR',
        total_amount: { value: '238.00', currency: 'EUR' },
        vat_amount: { value: '38.00', currency: 'EUR' },
        stamp_duty_amount: '0.00',
        credit_notes_ids: [],
        paid_at: null,
        items: [
            {
                title: 'Beratung',
                quantity: '2',
                unit: 'Std',
                unit_price: { value: '100.00', currency: 'EUR' },
                vat_rate: '0.19',
            },
        ],
        ...over,
    };
}
