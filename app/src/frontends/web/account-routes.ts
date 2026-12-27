/**
 * Account-connection routes (the web UI's write path): list connections, import an export
 * file, disconnect an account. Every write runs through the command layer (see commands.ts).
 * After a mutation the startup year-cache is stale, so a cache rebuild is scheduled on a
 * fresh tick (it does Paperless fetches → must run OUTSIDE the request handler); the client
 * polls GET /api/accounts/rebuild.
 */

import type { Hono } from 'hono';
import type { AccountSyncReport } from '../../core/actions/transactions.ts';
import {
    type EntityAccounts,
    type FintsConnect,
    type ImportResult,
    type QontoConnect,
    type RemoveMode,
    listConnections,
} from '../../core/actions/accounts.ts';
import { detectFormat, type ImportFormat } from '../../core/accounts/connections.ts';
import { runWebAction, webErrorText } from './commands.ts';

export interface AccountRouteDeps {
    entities: EntityAccounts[];
    /** Re-run the startup cache build (refreshes the tax/EÜR views after a mutation). */
    rebuildCache: () => Promise<void>;
}

interface JobState {
    status: 'idle' | 'running' | 'done' | 'error';
    error?: string;
}

/** Run `fn` on a FRESH tick (outside the request handler → no libsoup deadlock), tracking state. */
function runJob(state: JobState, fn: () => Promise<void>): void {
    state.status = 'running';
    state.error = undefined;
    setTimeout(() => {
        void (async () => {
            try {
                await fn();
                state.status = 'done';
            } catch (e) {
                state.status = 'error';
                state.error = webErrorText(e);
            }
        })();
    }, 0);
}

/** Sanity cap for an uploaded export (base64 chars ≈ 22 MB raw). */
const MAX_UPLOAD_B64 = 30_000_000;

export function registerAccountRoutes(app: Hono, deps: AccountRouteDeps): void {
    const rebuild: JobState = { status: 'idle' };
    const scheduleRebuild = () => {
        if (rebuild.status !== 'running') runJob(rebuild, () => deps.rebuildCache());
    };

    app.get('/api/accounts', (c) => c.json(listConnections(deps.entities)));
    app.get('/api/accounts/rebuild', (c) => c.json(rebuild));

    app.post('/api/accounts/import', async (c) => {
        let body: { format?: ImportFormat; filename?: string; contentBase64?: string; full?: boolean };
        try {
            body = await c.req.json();
        } catch {
            return c.json({ error: 'Ungültiger Request-Body.' }, 400);
        }
        const format = body.format ?? (body.filename ? detectFormat(body.filename) : null);
        if (!format) return c.json({ error: 'Format unbekannt — bitte ein Format wählen.' }, 400);
        if (!body.contentBase64) return c.json({ error: 'Keine Datei übergeben.' }, 400);
        if (body.contentBase64.length > MAX_UPLOAD_B64) return c.json({ error: 'Datei zu groß (max. ~22 MB).' }, 413);
        try {
            const result = await runWebAction<ImportResult>('import_account_file', {
                format,
                filename: body.filename || 'upload',
                bytesBase64: body.contentBase64,
                full: body.full,
            });
            scheduleRebuild();
            return c.json({ ...result, rebuilding: true });
        } catch (e) {
            return c.json({ error: webErrorText(e) }, 500);
        }
    });

    app.post('/api/accounts/remove', async (c) => {
        let body: { accountKey?: string; mode?: RemoveMode };
        try {
            body = await c.req.json();
        } catch {
            return c.json({ error: 'Ungültiger Request-Body.' }, 400);
        }
        if (!body.accountKey) return c.json({ error: 'Kein Konto angegeben.' }, 400);
        const mode: RemoveMode = body.mode === 'stop-sync' ? 'stop-sync' : 'delete-all';
        try {
            const r = await runWebAction<{ mode: RemoveMode; transactions: number }>('remove_connection', {
                accountKey: body.accountKey,
                mode,
            });
            if (mode === 'delete-all') scheduleRebuild();
            return c.json({ ...r, rebuilding: mode === 'delete-all' });
        } catch (e) {
            return c.json({ error: webErrorText(e) }, 500);
        }
    });

    // ── Live connections: save credentials (.env / fints-config.json) ──────────────────
    app.post('/api/accounts/connect/qonto', async (c) => {
        let b: Partial<QontoConnect>;
        try {
            b = await c.req.json();
        } catch {
            return c.json({ error: 'Ungültiger Request-Body.' }, 400);
        }
        if (!b.login || !b.secretKey) return c.json({ error: 'Login und SecretKey sind erforderlich.' }, 400);
        try {
            const answer = await runWebAction<{ env: string }>('connect_qonto', {
                login: b.login,
                secretKey: b.secretKey,
                env: b.env,
                bankAccountId: b.bankAccountId,
            });
            return c.json({ ok: true, ...answer });
        } catch (e) {
            return c.json({ error: webErrorText(e) }, 500);
        }
    });

    app.post('/api/accounts/connect/fints', async (c) => {
        let b: Partial<FintsConnect>;
        try {
            b = await c.req.json();
        } catch {
            return c.json({ error: 'Ungültiger Request-Body.' }, 400);
        }
        if (!b.name || !b.url || !b.blz || !b.user_id || !b.product_id || !b.pin)
            return c.json({ error: 'Name, URL, BLZ, Benutzer, Produkt-ID und PIN sind erforderlich.' }, 400);
        try {
            const answer = await runWebAction<{ name: string }>('connect_fints', {
                name: b.name,
                url: b.url,
                blz: b.blz,
                userId: b.user_id,
                productId: b.product_id,
                productVersion: b.product_version,
                pin: b.pin,
            });
            return c.json({ ok: true, ...answer });
        } catch (e) {
            return c.json({ error: webErrorText(e) }, 500);
        }
    });

    // ── Live sync: network → must run OUTSIDE the request handler (setTimeout job) ──────
    const sync: JobState & { reports: AccountSyncReport[] } = { status: 'idle', reports: [] };
    app.get('/api/accounts/sync', (c) => c.json(sync));
    app.post('/api/accounts/sync', async (c) => {
        if (sync.status === 'running') return c.json({ error: 'Ein Sync läuft bereits.' }, 409);
        let body: { account?: string } = {};
        try {
            body = await c.req.json();
        } catch {
            /* no body → sync all */
        }
        sync.reports = [];
        runJob(sync, async () => {
            // A bank that asks for a TAN asks at the terminal the server runs in.
            const { accounts } = await runWebAction<{ accounts: AccountSyncReport[] }>('sync_transactions', {
                account: body.account || undefined,
            });
            sync.reports = accounts;
            scheduleRebuild(); // new transactions → refresh the tax views
        });
        return c.json({ started: true });
    });
}
