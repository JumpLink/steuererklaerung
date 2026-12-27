/** The last open section in the storage of the browser. */

import { buildLastSections, parseLastSections, type LastSectionStore } from './last-section.ts';

const KEY = 'last-sections';

const stored = () => parseLastSections(JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[]);

export const systemSectionStore = (): LastSectionStore => ({
    getLastSection: (entityId) => stored().get(entityId),
    setLastSection: (entityId, view) =>
        localStorage.setItem(KEY, JSON.stringify(buildLastSections(stored().set(entityId, view)))),
});
