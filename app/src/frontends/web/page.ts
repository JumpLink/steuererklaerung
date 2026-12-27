/** The page itself: `dist/web` beside the program, built from `window/` (`build:web`). */

import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Hono } from 'hono';
import { etag } from 'hono/etag';

const FOLDER = join(dirname(fileURLToPath(import.meta.url)), 'web');

const FILES: Record<string, { file: string; type: string }> = {
    '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
    '/window.js': { file: 'window.js', type: 'text/javascript; charset=utf-8' },
};

/**
 * The page runs what the server gave it and talks to nobody else, so a text from a receipt or a bank statement
 * that got into it as markup could neither run a script nor send a figure away. Widgets set their sizes as
 * inline styles, and a receipt is shown from a `blob:`.
 */
const HEADERS = {
    'Content-Security-Policy': [
        "default-src 'none'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        "connect-src 'self'",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    // Asked for again each time and sent only when it changed: after an update the old page would not fit the server.
    'Cache-Control': 'no-cache',
};

export function registerPage(app: Hono, folder: string = FOLDER): void {
    app.use('/', etag());
    app.use('/window.js', etag());
    for (const [path, { file, type }] of Object.entries(FILES)) {
        app.get(path, async (c) =>
            c.body(new Uint8Array(await readFile(join(folder, file))), 200, { 'Content-Type': type, ...HEADERS }),
        );
    }
}
