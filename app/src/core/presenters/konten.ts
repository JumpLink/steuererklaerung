/**
 * Konten presenter — the accounts read/derive shared by the desktop Konten view and the web account
 * routes. It owns:
 *   - {@link toEntityAccounts}: the entity → EntityAccounts shaping, used by BOTH the web server (to
 *     pass `deps.entities` into the account routes) and the desktop connection list;
 *   - {@link loadConnections}: the desktop's global connection list — resolve every entity fresh from
 *     the store (transactionsSummary + resolveWorkspaceEntities), then listConnections;
 *   - {@link loadAccountTargets}: whom a new account can be given to.
 *
 * Pure TS (core + `@steuererklaerung/*` only) — no gi://, GTK/Adwaita, DOM, Hono, yargs or zod; runs on GJS
 * in every frontend.
 */

import { listConnections, type ConnectionInfo, type EntityAccounts } from '../actions/accounts.ts';
import { assertAccountsMovable } from '../actions/entities.ts';
import { accountOwner } from '../actions/entity-setup.ts';
import { loadManifest, resolveWorkspaceEntities, type Manifest } from '../config/index.ts';
import { transactionsSummary } from '../actions/transactions.ts';

export type { ConnectionInfo, EntityAccounts, RemoveMode } from '../actions/accounts.ts';
export type { AccountSyncReport } from '../actions/transactions.ts';

/** Reduce workspace entities to the {id,name,accountKeys} triples listConnections labels accounts by. */
export function toEntityAccounts(entities: { id: string; name: string; accountKeys: string[] }[]): EntityAccounts[] {
    return entities.map((e) => ({ id: e.id, name: e.name, accountKeys: e.accountKeys }));
}

/**
 * Every connected account across all entities (synchronous, store-only), each labelled with its
 * entity. The connection list is global (not entity-scoped), so we resolve the full workspace fresh
 * from the store here — the same resolver the entity switcher uses — and label each account with it.
 */
export function loadConnections(): ConnectionInfo[] {
    const storeKeys = transactionsSummary().accounts.map((a) => a.accountKey);
    const entities = toEntityAccounts(resolveWorkspaceEntities(storeKeys));
    return listConnections(entities).accounts;
}

/** Whom a new account can be given to. */
export interface AccountTargets {
    /** `refusal` says why the account cannot be taken from the one who has it. */
    entities: { id: string; name: string; refusal?: string }[];
    /** Who has the accounts of `pattern` today. */
    owner: { id: string; name: string } | null;
}

function refusalFor(pattern: string, entityId: string, manifest: Manifest): string | undefined {
    try {
        assertAccountsMovable([pattern], entityId, manifest);
        return undefined;
    } catch (err) {
        return err instanceof Error ? err.message : String(err);
    }
}

/** The entities for an account; null without a workspace, when there is nobody it could belong to. */
export function loadAccountTargets(pattern?: string): AccountTargets | null {
    let manifest: Manifest;
    try {
        manifest = loadManifest();
    } catch {
        return null;
    }
    return {
        entities: manifest.entities.map(({ id, name }) => ({
            id,
            name,
            refusal: pattern ? refusalFor(pattern, id, manifest) : undefined,
        })),
        owner: (pattern && accountOwner(manifest, pattern)) || null,
    };
}
