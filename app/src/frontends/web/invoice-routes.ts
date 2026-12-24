/**
 * Outgoing-invoice routes for the "Rechnungen" view: capabilities, detail, PDF and XRechnung bytes,
 * drafts and the lifecycle. Whatever may ask Qonto runs as a job the client polls (see jobs.ts); the
 * same way for both back-ends, so the client does not have to know which one it talks to.
 */

import type { Hono } from 'hono';
import { runWebAction, webErrorText } from './commands.ts';
import { JobBoard } from './jobs.ts';
import { entityOf, type MetaInfo } from './routes.ts';
import { getInvoiceCapabilities } from '../../core/actions/outgoing-invoices.ts';
import {
    loadInvoiceDetail,
    loadInvoicePdf,
    loadInvoiceXml,
    loadPaymentCandidates,
} from '../../core/presenters/rechnungen.ts';
import type { CreateInvoiceInput } from '../../core/invoices/provider.ts';

export interface InvoiceRouteDeps {
    meta: MetaInfo;
}

export function registerInvoiceRoutes(app: Hono, deps: InvoiceRouteDeps): void {
    const { meta } = deps;
    const jobs = new JobBoard();

    // ── The entity back-end + its capabilities (UIs gate actions on this) ────────────────
    app.get('/api/invoicing/capabilities', (c) => {
        const entity = entityOf(meta, c.req.query('entity'));
        if (!entity) return c.json({ error: 'Keine Entität konfiguriert.' }, 404);
        try {
            return c.json(getInvoiceCapabilities(entity.id));
        } catch (e) {
            return c.json({ error: webErrorText(e) }, 500);
        }
    });

    // ── The state of a job started below ─────────────────────────────────────────────────
    app.get('/api/invoice-jobs/:jobId', (c) => {
        const job = jobs.take(c.req.param('jobId'));
        return job ? c.json(job) : c.json({ error: 'Job nicht gefunden.' }, 404);
    });

    // ── One invoice in detail ────────────────────────────────────────────────────────────
    app.get('/api/invoices/:id/detail', (c) => {
        const entity = entityOf(meta, c.req.query('entity'));
        if (!entity) return c.json({ error: 'Keine Entität konfiguriert.' }, 404);
        const id = c.req.param('id');
        return c.json(
            jobs.start(async () => {
                const invoice = await loadInvoiceDetail(entity.id, id);
                if (!invoice) throw new Error('Rechnung nicht gefunden.');
                return invoice;
            }),
        );
    });

    // ── The invoice PDF: rendered bytes (self only; a Qonto invoice links to its hosted page) ──
    app.get('/api/invoices/:id/pdf', async (c) => {
        const entity = entityOf(meta, c.req.query('entity'));
        if (!entity) return c.json({ error: 'Keine Entität konfiguriert.' }, 404);
        if (getInvoiceCapabilities(entity.id).capabilities.pdf !== 'local') {
            return c.json({ error: 'Das PDF liegt bei Qonto.' }, 404);
        }
        try {
            const file = await loadInvoicePdf(entity.id, c.req.param('id'));
            if (!file || file.kind !== 'bytes') return c.json({ error: 'Kein PDF verfügbar.' }, 404);
            return new Response(new Uint8Array(file.bytes), {
                headers: {
                    'Content-Type': 'application/pdf',
                    'Content-Disposition': `inline; filename="${encodeURIComponent(file.filename)}"`,
                    'X-Content-Type-Options': 'nosniff',
                },
            });
        } catch (e) {
            return c.json({ error: webErrorText(e) }, 501);
        }
    });

    // ── The XRechnung XML (self only) as a download ──────────────────────────────────────
    app.get('/api/invoices/:id/xml', async (c) => {
        const entity = entityOf(meta, c.req.query('entity'));
        if (!entity) return c.json({ error: 'Keine Entität konfiguriert.' }, 404);
        try {
            const file = await loadInvoiceXml(entity.id, c.req.param('id'));
            if (!file || file.kind !== 'bytes') return c.json({ error: 'Kein XRechnung-Export verfügbar.' }, 404);
            return new Response(new Uint8Array(file.bytes), {
                headers: {
                    'Content-Type': 'application/xml',
                    'Content-Disposition': `attachment; filename="${encodeURIComponent(file.filename)}"`,
                    'X-Content-Type-Options': 'nosniff',
                },
            });
        } catch (e) {
            return c.json({ error: webErrorText(e) }, 501);
        }
    });

    // ── Create / update a DRAFT ──────────────────────────────────────────────────────────
    app.post('/api/invoices/draft', async (c) => {
        const entity = entityOf(meta, c.req.query('entity'));
        if (!entity) return c.json({ error: 'Keine Entität konfiguriert.' }, 404);
        let body: { id?: string; input: CreateInvoiceInput };
        try {
            body = await c.req.json();
        } catch {
            return c.json({ error: 'Ungültiger Request-Body.' }, 400);
        }
        return c.json(
            jobs.start(() =>
                runWebAction('save_outgoing_invoice_draft', { entityId: entity.id, input: body.input, id: body.id }),
            ),
        );
    });

    // ── Festschreiben ────────────────────────────────────────────────────────────────────
    app.post('/api/invoices/:id/finalize', (c) => {
        const entity = entityOf(meta, c.req.query('entity'));
        if (!entity) return c.json({ error: 'Keine Entität konfiguriert.' }, 404);
        const id = c.req.param('id');
        return c.json(jobs.start(() => runWebAction('finalize_outgoing_invoice', { entityId: entity.id, id })));
    });

    // ── Suggest the settling transaction ─────────────────────────────────────────────────
    app.get('/api/invoices/:id/payment-candidates', (c) => {
        const entity = entityOf(meta, c.req.query('entity'));
        if (!entity) return c.json({ error: 'Keine Entität konfiguriert.' }, 404);
        const id = c.req.param('id');
        return c.json(jobs.start(() => loadPaymentCandidates(entity.id, id)));
    });

    // ── Mark paid ────────────────────────────────────────────────────────────────────────
    app.post('/api/invoices/:id/mark-paid', async (c) => {
        const entity = entityOf(meta, c.req.query('entity'));
        if (!entity) return c.json({ error: 'Keine Entität konfiguriert.' }, 404);
        const id = c.req.param('id');
        // An empty body is fine: then today counts, or the booking date of the transaction.
        const body: { paidOn?: string; txId?: string } = await c.req.json().catch(() => ({}));
        return c.json(
            jobs.start(() =>
                runWebAction('mark_outgoing_invoice_paid', {
                    entityId: entity.id,
                    id,
                    paidAt: body.paidOn || undefined,
                    txId: body.txId || undefined,
                }),
            ),
        );
    });

    // ── Delete a DRAFT ───────────────────────────────────────────────────────────────────
    app.post('/api/invoices/:id/delete', (c) => {
        const entity = entityOf(meta, c.req.query('entity'));
        if (!entity) return c.json({ error: 'Keine Entität konfiguriert.' }, 404);
        const id = c.req.param('id');
        return c.json(jobs.start(() => runWebAction('delete_outgoing_invoice_draft', { entityId: entity.id, id })));
    });

    // ── Cancel via storno ────────────────────────────────────────────────────────────────
    app.post('/api/invoices/:id/cancel', async (c) => {
        const entity = entityOf(meta, c.req.query('entity'));
        if (!entity) return c.json({ error: 'Keine Entität konfiguriert.' }, 404);
        const id = c.req.param('id');
        const body: { reason?: string } = await c.req.json().catch(() => ({}));
        return c.json(
            jobs.start(() => runWebAction('cancel_outgoing_invoice', { entityId: entity.id, id, reason: body.reason })),
        );
    });
}
