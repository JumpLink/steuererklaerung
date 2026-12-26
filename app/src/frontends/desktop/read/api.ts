/**
 * The answers behind {@link ReadApi}, wherever they run: in the desktop's read worker (reader.ts), or in
 * the window's own process where no worker can be started (Android).
 */

import { createPresenterSession, type PresenterSession } from '../../../core/presenters/session.ts';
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

/** Everything the pages may ask for, answered from one presenter session of its own. */
export function createReadApi(): ReadApi {
    let session: PresenterSession | undefined;
    const sess = (): PresenterSession => (session ??= createPresenterSession());

    return {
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
}
