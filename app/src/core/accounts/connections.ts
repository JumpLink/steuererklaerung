/** What is known about an account by its name alone: the file it comes from, the key it gets, how it syncs. */

import type { ImportResult } from '../actions/accounts.ts';

export const IMPORT_FORMATS = ['camt', 'paypal', 'qonto-xls', 'amazon'] as const;
export type ImportFormat = (typeof IMPORT_FORMATS)[number];
const EXT_FORMAT: Record<string, ImportFormat> = { xml: 'camt', xls: 'qonto-xls', xlsx: 'qonto-xls' };

/** Best-effort format guess from the filename (CSV stays ambiguous → user picks). */
export function detectFormat(filename: string): ImportFormat | null {
    const ext = filename.toLowerCase().split('.').pop() ?? '';
    return EXT_FORMAT[ext] ?? null;
}

/**
 * The account-key pattern a new live connection will produce, so it can be routed to an entity
 * before its first sync has created a single key. Mirrors the keys `syncTransactions` writes:
 * `qonto:<bankAccountId>` and `fints:<configName>:<accountNumber>`.
 */
export function connectionAccountPattern(source: 'qonto' | 'fints', fintsName = ''): string {
    return source === 'qonto' ? 'qonto:*' : `fints:${fintsName.trim()}:*`;
}

/** The account keys an import created, for routing them to an entity. Enrich formats create none. */
export function importedAccountKeys(result: ImportResult): string[] {
    return [...new Set((result.reports ?? []).map((r) => r.accountKey).filter(Boolean))];
}

/**
 * The syncTransactions `account` scope for one connection: the literal "qonto" for Qonto, else the
 * FinTS *config name* — the accountKey's second segment (e.g. `fints:musterbank-privat:DE…` →
 * `musterbank-privat`). A FinTS login can hold several bank accounts, so syncing one FinTS card pulls
 * that whole login (the finest granularity the sync action offers).
 */
export function accountSyncScope(a: { source: string; accountKey: string }): string {
    return a.source === 'fints' ? a.accountKey.split(':')[1] : 'qonto';
}
