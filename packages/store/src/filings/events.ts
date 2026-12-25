/**
 * What happens to a filing after it was sent, on the SQLite `filing_events` table (schema v31): a
 * letter with a question, the notice, and what to do differently in the next return. Pure data layer
 * like repo.ts: the caller passes the id and the `at` timestamp. That the filing exists is the
 * ACTION layer's concern, as for `filing_documents`.
 */

import type { LedgerDatabase } from '../ledger/db.ts';
import type { FilingEvent, FilingEventPatch, FilingEventType, NewFilingEvent } from './types.ts';

interface FilingEventRow {
    id: string;
    entity_id: string;
    kind: string;
    period: string;
    type: string;
    date: string;
    due_date: string | null;
    document_ref: string | null;
    note: string | null;
    closed_at: string | null;
    created_at: string;
    updated_at: string;
}

function rowToEvent(row: FilingEventRow): FilingEvent {
    return {
        id: row.id,
        entityId: row.entity_id,
        kind: row.kind,
        period: row.period,
        type: row.type as FilingEventType,
        date: row.date,
        dueDate: row.due_date,
        documentRef: row.document_ref,
        note: row.note,
        closedAt: row.closed_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
    };
}

export function getFilingEvent(db: LedgerDatabase, id: string): FilingEvent | null {
    const row = db.prepare('SELECT * FROM filing_events WHERE id = ?').get(id) as unknown as FilingEventRow | undefined;
    return row ? rowToEvent(row) : null;
}

export function addFilingEvent(db: LedgerDatabase, event: NewFilingEvent, at: string): FilingEvent {
    db.prepare(
        `INSERT INTO filing_events (id, entity_id, kind, period, type, date, due_date, document_ref, note,
                                    closed_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    ).run(
        event.id,
        event.entityId,
        event.kind,
        event.period,
        event.type,
        event.date,
        event.dueDate ?? null,
        event.documentRef ?? null,
        event.note ?? null,
        at,
        at,
    );
    return getFilingEvent(db, event.id)!;
}

/** Change the deadline, the note or the closing date; omitted fields stay. Null when there is no such event. */
export function updateFilingEvent(
    db: LedgerDatabase,
    id: string,
    patch: FilingEventPatch,
    at: string,
): FilingEvent | null {
    const before = getFilingEvent(db, id);
    if (!before) return null;
    const next = {
        dueDate: patch.dueDate === undefined ? before.dueDate : patch.dueDate,
        note: patch.note === undefined ? before.note : patch.note,
        closedAt: patch.closedAt === undefined ? before.closedAt : patch.closedAt,
    };
    db.prepare('UPDATE filing_events SET due_date = ?, note = ?, closed_at = ?, updated_at = ? WHERE id = ?').run(
        next.dueDate,
        next.note,
        next.closedAt,
        at,
        id,
    );
    return { ...before, ...next, updatedAt: at };
}

/** Events by date, oldest first; all given filters AND together. */
export function listFilingEvents(
    db: LedgerDatabase,
    opts: { entityId?: string; kind?: string; period?: string; open?: boolean } = {},
): FilingEvent[] {
    const clauses: string[] = [];
    const params: string[] = [];
    for (const [column, value] of [
        ['entity_id', opts.entityId],
        ['kind', opts.kind],
        ['period', opts.period],
    ] as const) {
        if (!value) continue;
        clauses.push(`${column} = ?`);
        params.push(value);
    }
    if (opts.open) clauses.push('closed_at IS NULL');
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
        .prepare(`SELECT * FROM filing_events ${where} ORDER BY date, created_at, id`)
        .all(...params) as unknown as FilingEventRow[];
    return rows.map(rowToEvent);
}

/** Returns true if a row was removed. */
export function removeFilingEvent(db: LedgerDatabase, id: string): boolean {
    if (!getFilingEvent(db, id)) return false;
    db.prepare('DELETE FROM filing_events WHERE id = ?').run(id);
    return true;
}
