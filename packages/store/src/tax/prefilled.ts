/** The receipts fetched from ELSTER for a year, on the SQLite table `prefilled_receipts` (schema v34). */

import { type LedgerDatabase, withTransaction } from '../ledger/db.ts';
import type { PrefilledReceipt } from './types.ts';

interface ReceiptRow {
    entity_id: string;
    year: number;
    id: string;
    kind: string;
    version: string | null;
    hash: string | null;
    xml: string;
    fetched_at: string;
}

export function listPrefilledReceipts(db: LedgerDatabase, entityId: string, year: number): PrefilledReceipt[] {
    const rows = db
        .prepare('SELECT * FROM prefilled_receipts WHERE entity_id = ? AND year = ? ORDER BY kind, id')
        .all(entityId, year) as unknown as ReceiptRow[];
    return rows.map((r) => ({
        entityId: r.entity_id,
        year: r.year,
        id: r.id,
        kind: r.kind,
        version: r.version,
        hash: r.hash,
        xml: r.xml,
        fetchedAt: r.fetched_at,
    }));
}

/**
 * Keep exactly these receipts for the year: ELSTER lists what is valid now, so one it no longer names was
 * corrected or withdrawn.
 */
export function replacePrefilledReceipts(
    db: LedgerDatabase,
    entityId: string,
    year: number,
    receipts: readonly Omit<PrefilledReceipt, 'entityId' | 'year'>[],
): void {
    withTransaction(db, () => {
        db.prepare('DELETE FROM prefilled_receipts WHERE entity_id = ? AND year = ?').run(entityId, year);
        const insert = db.prepare(
            `INSERT INTO prefilled_receipts (entity_id, year, id, kind, version, hash, xml, fetched_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const r of receipts) insert.run(entityId, year, r.id, r.kind, r.version, r.hash, r.xml, r.fetchedAt);
    });
}
