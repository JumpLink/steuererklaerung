/**
 * FinTS action wrappers for CLI commands.
 */

import { loadFinTSConfig, getAccountConfig } from '../config/index.ts';
import {
    synchronize,
    getAccounts,
    getTanMethods,
    getBalance,
    getStatements,
    savedAccounts,
    savedTanMethods,
} from '../clients/fints/index.ts';
import { stripSecrets } from '../lib/strip-secrets.ts';

export async function fintsSync(accountName?: string) {
    const config = loadFinTSConfig();
    const account = getAccountConfig(config, accountName);
    return synchronize(account);
}

export function fintsAccounts(accountName?: string) {
    const config = loadFinTSConfig();
    const account = getAccountConfig(config, accountName);
    return getAccounts(account);
}

export function fintsTanMethods(accountName?: string) {
    const config = loadFinTSConfig();
    const account = getAccountConfig(config, accountName);
    return getTanMethods(account);
}

export async function fintsBalance(accountNumber: string, accountName?: string) {
    const config = loadFinTSConfig();
    const account = getAccountConfig(config, accountName);
    return getBalance(account, accountNumber);
}

export async function fintsTransactions(accountNumber: string, accountName?: string, from?: string, to?: string) {
    const config = loadFinTSConfig();
    const account = getAccountConfig(config, accountName);
    const fromDate = from ? new Date(from) : undefined;
    const toDate = to ? new Date(to) : undefined;
    return getStatements(account, accountNumber, fromDate, toDate);
}

/** The answer of an offline FinTS read: the data, or the instruction to run a sync first. */
export type FintsOfflineRead<T> =
    | { synced: true; account: string; items: T[] }
    | { synced: false; account: string; items: []; message: string };

function syncFirst(account: string): string {
    return `Nothing is saved for “${account}” yet. The person has to run a sync for this account first (request_bank_fetch with operation "sync").`;
}

/**
 * The bank accounts of the last sync, for a reader that must not fail on "no sync yet" — and that
 * never sees a secret. Reads the persisted banking data only; the bank is not contacted.
 */
export function readFintsAccounts(accountName?: string): FintsOfflineRead<unknown> {
    const account = getAccountConfig(loadFinTSConfig(), accountName);
    const items = savedAccounts(account);
    if (!items) return { synced: false, account: account.name, items: [], message: syncFirst(account.name) };
    return { synced: true, account: account.name, items: stripSecrets(items) as unknown[] };
}

/** The TAN methods of the last sync — the same contract as {@link readFintsAccounts}. */
export function readFintsTanMethods(accountName?: string): FintsOfflineRead<unknown> {
    const account = getAccountConfig(loadFinTSConfig(), accountName);
    const items = savedTanMethods(account);
    if (!items) return { synced: false, account: account.name, items: [], message: syncFirst(account.name) };
    return { synced: true, account: account.name, items: stripSecrets(items) as unknown[] };
}
