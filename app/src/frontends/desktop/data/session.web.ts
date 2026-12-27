/** In a browser the session lives on the server; a view only tells it what to forget. */

import type { PresenterSession } from '../../../core/presenters/session.ts';
import { readClientIfStarted } from '../read/index.ts';

const session: Pick<PresenterSession, 'invalidate' | 'reloadDms'> = {
    invalidate: (entityId, year) => readClientIfStarted()?.invalidate(entityId, year),
    reloadDms: (entityId) => readClientIfStarted()?.reloadDms(entityId),
};

export const appSession = (): PresenterSession => session as PresenterSession;
