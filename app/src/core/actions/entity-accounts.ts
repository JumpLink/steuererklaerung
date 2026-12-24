/** Which store accounts belong to an entity. */

import { transactionsSummary } from '@steuererklaerung/store';
import { loadManifest, resolveWorkspaceEntities } from '../config/index.ts';

/** The store account keys that belong to one workspace entity. */
export function entityAccountKeys(entityId: string, path?: string): string[] {
    const storeKeys = transactionsSummary().accounts.map((a) => a.accountKey);
    const resolved = resolveWorkspaceEntities(storeKeys, loadManifest(path));
    return resolved.find((e) => e.id === entityId)?.accountKeys ?? [];
}
