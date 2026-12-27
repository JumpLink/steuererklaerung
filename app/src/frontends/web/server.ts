/**
 * The web server: the page with the window of the app, and the window's way to the core (`window/server.ts`).
 *
 * Whoever may use it: guard.ts (only its own pages) and session-token.ts (only with the token of this
 * start). Bound to 127.0.0.1 unless told otherwise, because the page shows figures and tax numbers.
 */

import 'dotenv/config';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';

import { ensureDemoSeeded } from '../../core/actions/demo-seed.ts';
import { isLoopback, ownPagesOnly } from './guard.ts';
import { registerPage } from './page.ts';
import { openAddress, sessionOnly, sessionToken } from './session-token.ts';
import { speakTheLanguage } from './window/catalogue.ts';
import { registerWindowRoutes } from './window/server.ts';

export interface StartWebServerOptions {
    port?: number;
    host?: string;
    /** Host names under which browsers may reach the server, besides `localhost` and its addresses. */
    allowedHosts?: string[];
}

/** Never settles: the GLib loop (index.ts) keeps serving, as for the MCP server on stdio. */
export async function startWebServer(options: StartWebServerOptions = {}): Promise<never> {
    const { port = 3000, host = '127.0.0.1', allowedHosts = [] } = options;
    const token = sessionToken();
    // The demo has its contacts, invoices and receipts only once they are made.
    await ensureDemoSeeded();

    const app = new Hono();
    app.use('*', ownPagesOnly([host, ...allowedHosts]));
    app.use('*', sessionOnly(token, port));
    registerWindowRoutes(app, speakTheLanguage());
    registerPage(app);

    serve({ fetch: app.fetch, port, hostname: host }, (info) => {
        console.error(`[web] ${openAddress(host, info.port, token)}`);
        if (!isLoopback(host)) {
            console.error(
                '[web] Der Server ist im Netz erreichbar und überträgt unverschlüsselt. Außerhalb eines vertrauten Netzes gehört ein Proxy mit TLS davor.',
            );
        }
    });
    return new Promise<never>(() => {});
}
