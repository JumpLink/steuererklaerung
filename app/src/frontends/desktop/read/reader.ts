/**
 * The read worker: the only place in the app process that reads the ledger for the pages it serves.
 *
 * The GTK main thread holds no read connection — a SQLite read plus the EÜR aggregation over a few
 * thousand bookings is hundreds of milliseconds, and that is a window that has stopped repainting.
 * Here it runs on a second thread with its own presenter session (own memo caches, own connection),
 * and answers through Comlink. Writes stay on the main thread and tell this session to drop its memos
 * through `invalidate`.
 *
 * Thin on purpose: every query lives in queries.ts. The built file is `reader.worker.<ext>` beside the
 * app bundle — the gjsify bundler rewrites the `new Worker(new URL(…))` in channel.ts to it.
 */

// First, for its side effect: binds the catalogue before any other module is evaluated, so the texts
// the core builds in this thread (Hinweise, error messages) are translated. No GTK is initialised.
import '../i18n-init.ts';

import * as Comlink from 'comlink';
import { createPresenterSession, type PresenterSession } from '../../../core/presenters/session.ts';
import { guardStore } from '../../../core/vault/state.ts';
import { guard } from '../worker/reply.ts';
import type { ReadApi } from './protocol.ts';
import {
    absendenQuery,
    auswertungenQuery,
    documentsQuery,
    enrichedTransactionsQuery,
    euerCategoriesQuery,
    figureExplanationQuery,
    freiVerfuegbarQuery,
    homeQuery,
    steuerQuery,
    steuererklaerungQuery,
    transaktionenQuery,
} from './queries.ts';

guardStore();

let session: PresenterSession | undefined;
const sess = (): PresenterSession => (session ??= createPresenterSession());

const api: ReadApi = {
    home: (entity, year) => guard(() => homeQuery(sess(), entity, year)),
    freiVerfuegbar: (entity, year) => guard(() => freiVerfuegbarQuery(sess(), entity, year)),
    auswertungen: (entity, year) => guard(() => auswertungenQuery(sess(), entity, year)),
    transaktionen: (entity, year) => guard(() => transaktionenQuery(sess(), entity, year)),
    steuer: (entity, year) => guard(() => steuerQuery(sess(), entity, year)),
    steuererklaerung: (entity, year) => guard(() => steuererklaerungQuery(sess(), entity, year)),
    absenden: (entity, year, targets) => guard(() => absendenQuery(sess(), entity, year, targets)),
    figureExplanation: (entity, year, ref) => guard(() => figureExplanationQuery(sess(), entity, year, ref)),
    euerCategories: (entity, year) => guard(() => euerCategoriesQuery(sess(), entity, year)),
    enrichedTransactions: (entity, year) => guard(() => enrichedTransactionsQuery(sess(), entity, year)),
    documents: (entity, year) => guard(() => documentsQuery(sess(), entity, year)),
    invalidate: async (entityId, year) => {
        session?.invalidate(entityId, year);
    },
    reloadDms: async (entityId) => {
        session?.reloadDms(entityId);
    },
    ping: async () => 'pong',
};

Comlink.expose(api);
