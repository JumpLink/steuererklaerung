/** What the setup assistant has to know before it asks its first question. */

import { getStoreDir } from '@steuererklaerung/store';

import { isFirstRun } from '../actions/entities.ts';
import { accountOwner, sharedPaperless } from '../actions/entity-setup.ts';
import { transactionsSummary } from '../actions/transactions.ts';
import { getManifestPath, loadManifest } from '../config/index.ts';
import type { EntitySetupMode, SharedPaperless } from '../lib/entity-setup.ts';

export interface EntitySetupForm {
    mode: EntitySetupMode;
    /** The Paperless instance the other entities use; its token is not in here. */
    paperless: SharedPaperless | null;
    /** Every account of the store, with the name of the entity that has it today. */
    accounts: { key: string; owner: string | null }[];
    /**
     * Where the files will really land, not the default: with STEUER_WORKSPACE or TRANSACTIONS_DATA_DIR set, or
     * a manifest already in the working directory, the write goes somewhere else entirely, and a promise
     * about the wrong path is worse than no promise.
     */
    manifestPath: string;
    storeDir: string;
}

/** Empty, not an error, when there is no store yet. */
function accountKeys(): string[] {
    try {
        return transactionsSummary().accounts.map((a) => a.accountKey);
    } catch {
        return [];
    }
}

export function loadEntitySetupForm(): EntitySetupForm {
    const mode = isFirstRun() ? 'first-run' : 'new-entity';
    const manifest = mode === 'new-entity' ? loadManifest() : null;
    return {
        mode,
        paperless: sharedPaperless(manifest),
        accounts: accountKeys().map((key) => ({ key, owner: accountOwner(manifest, key)?.name ?? null })),
        manifestPath: getManifestPath(),
        storeDir: getStoreDir(),
    };
}
