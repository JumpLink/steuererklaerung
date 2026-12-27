/**
 * Where the window of a browser reaches the core: the same reads and actions the desktop window uses, by name, and
 * only the ones in reads.ts and actions.ts. Who may ask at all is guard.ts and session-token.ts, in front of every
 * route.
 *
 * An answer is always a `Reply`, so a failure arrives with its details and becomes the same error class as on the
 * desktop.
 */

import type { Context, Hono } from 'hono';

import { runAction } from '../../../core/commands/catalog/run.ts';
import { manifestRevision } from '../../../core/config/index.ts';
import { createPresenterSession, type PresenterSession } from '../../../core/presenters/session.ts';
import { loadWorkspaceModel, type EntityModel, type WorkspaceModel } from '../../../core/presenters/workspace.ts';
import { createReadApi } from '../../desktop/read/api.ts';
import { guard, serializeError, type Reply } from '../../desktop/worker/reply.ts';
import { FOR_THE_BROWSER, type WebSetting } from './actions.ts';
import { isWebRead, readArguments, takesEntity } from './reads.ts';
import { SETTINGS_RULES } from './settings-rules.ts';
import { fromWire, toWire } from './wire.ts';

type Ask = (...args: unknown[]) => Promise<Reply<unknown>>;

/** An outbound `fetch` deadlocks inside a running handler of the GJS libsoup server; a fresh tick is outside of it. */
const onFreshTick = <T>(work: () => Promise<T>): Promise<T> =>
    new Promise((resolve, reject) => setTimeout(() => void work().then(resolve, reject), 0));

/** The request itself is wrong; everything else that fails is an answer. */
class Refused extends Error {
    constructor(
        readonly status: 400 | 404,
        message: string,
    ) {
        super(message);
    }
}

const badRequest = <T>(parse: () => T): T => {
    try {
        return parse();
    } catch (err) {
        throw new Refused(400, err instanceof Error ? err.message : String(err));
    }
};

/** One core for all pages of the server. */
class WindowCore {
    #revision: string | null | undefined;
    #session: PresenterSession | undefined;
    #workspace: WorkspaceModel | undefined;
    #reads = createReadApi(() => this.#open());

    #open(): PresenterSession {
        return (this.#session ??= createPresenterSession());
    }

    /** A changed manifest, whoever wrote it, may name other entities and other document stores: begin anew. */
    #refresh(): void {
        const revision = manifestRevision();
        if (revision === this.#revision) return;
        this.#revision = revision;
        this.#session = undefined;
        this.#workspace = undefined;
        this.#reads = createReadApi(() => this.#open());
    }

    #entity(id: unknown): EntityModel {
        this.#workspace ??= loadWorkspaceModel();
        const found = this.#workspace.entities.find((entity) => entity.id === id);
        if (!found) throw new Refused(404, `There is no entity ${String(id)}.`);
        return found;
    }

    /** What was remembered may be old after a write. */
    forget(): void {
        this.#workspace = undefined;
        this.#session?.invalidate();
    }

    read(name: string, body: unknown): Promise<Reply<unknown>> {
        if (!isWebRead(name)) throw new Refused(404, `There is no read ${name}.`);
        const args = badRequest(() => readArguments(name, body));
        this.#refresh();
        if (takesEntity(name)) args[0] = this.#entity(args[0]);
        return (this.#reads as unknown as Record<string, Ask>)[name]!(...args);
    }

    async act(name: string, input: unknown, signal: AbortSignal): Promise<Reply<unknown>> {
        if (!FOR_THE_BROWSER.has(name)) throw new Refused(404, `There is no action ${name}.`);
        if (typeof input !== 'object' || input === null || Array.isArray(input))
            throw new Refused(400, `${name}: wrong input.`);
        // A path names a file of the server: the manifest to write, or a file to import.
        if (Object.hasOwn(input, 'path')) throw new Refused(400, `${name}: a browser has no path to give.`);
        if (Object.hasOwn(SETTINGS_RULES, name))
            badRequest(() => SETTINGS_RULES[name as WebSetting](input as Record<string, unknown>));
        this.#refresh();
        const open = () => this.#open();
        const extra = {
            get session() {
                return open();
            },
        };
        try {
            return await guard(() => runAction(name, input, { origin: 'web', context: { signal, extra } }));
        } finally {
            // Also after a failure: part of it may have been written.
            this.forget();
        }
    }
}

/** `catalogue` is what the page translates with: the compiled one of the server's language, `null` for English. */
export function registerWindowRoutes(app: Hono, catalogue: Uint8Array | null = null): void {
    const core = new WindowCore();
    const running = new Map<string, AbortController>();

    const answer = async (c: Context, work: (body: unknown) => Promise<Reply<unknown>>): Promise<Response> => {
        const text = await c.req.text();
        let reply: Reply<unknown>;
        try {
            const body = badRequest(() => fromWire(text));
            reply = await onFreshTick(async () => work(body));
        } catch (err) {
            if (err instanceof Refused) return c.json({ error: err.message }, err.status);
            reply = { ok: false, error: serializeError(err) };
        }
        return c.body(toWire(reply), 200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    };

    app.get('/api/window/catalogue', (c) =>
        catalogue
            ? c.body(catalogue as Uint8Array<ArrayBuffer>, 200, { 'Content-Type': 'application/octet-stream' })
            : c.body(null, 204),
    );

    app.post('/api/window/read/:name', (c) => answer(c, (body) => core.read(c.req.param('name'), body)));

    app.post('/api/window/action/:name', async (c) => {
        const call = c.req.header('x-call');
        const controller = new AbortController();
        if (call) running.set(call, controller);
        try {
            return await answer(c, (body) => core.act(c.req.param('name'), body, controller.signal));
        } finally {
            if (call) running.delete(call);
        }
    });

    /** Stops an action that listens to being cancelled; its own call then answers. */
    app.post('/api/window/cancel/:call', (c) => {
        running.get(c.req.param('call'))?.abort();
        return c.body(null, 204);
    });

    app.post('/api/window/forget', (c) => {
        core.forget();
        return c.body(null, 204);
    });
}
