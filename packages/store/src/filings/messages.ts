/**
 * What is written to the tax office about a filing, on the SQLite tables `tax_office_messages` and
 * `tax_office_message_files` (schema v33). Pure data layer like events.ts: the caller passes the id
 * and the `at` timestamp, and decides whether a message may still change.
 */

import { type LedgerDatabase, withTransaction } from '../ledger/db.ts';
import type {
    NewTaxOfficeMessage,
    TaxOfficeMessage,
    TaxOfficeMessageDetails,
    TaxOfficeMessageFile,
    TaxOfficeMessageState,
    TaxOfficeMessageStatus,
    TaxOfficeMessageType,
} from './types.ts';

interface MessageRow {
    id: string;
    entity_id: string;
    kind: string;
    period: string;
    type: string;
    subject: string | null;
    text: string | null;
    details: string;
    event_id: string | null;
    status: string;
    transfer_ticket: string | null;
    server_protocol: string | null;
    sent_at: string | null;
    created_at: string;
    updated_at: string;
}

function filesOf(db: LedgerDatabase, messageId: string): TaxOfficeMessageFile[] {
    const rows = db
        .prepare(
            'SELECT document_ref, name, sha256, size FROM tax_office_message_files WHERE message_id = ? ORDER BY position',
        )
        .all(messageId) as unknown as { document_ref: string; name: string; sha256: string; size: number }[];
    return rows.map((r) => ({ documentRef: r.document_ref, name: r.name, sha256: r.sha256, size: r.size }));
}

function rowToMessage(db: LedgerDatabase, row: MessageRow): TaxOfficeMessage {
    return {
        id: row.id,
        entityId: row.entity_id,
        kind: row.kind,
        period: row.period,
        type: row.type as TaxOfficeMessageType,
        subject: row.subject,
        text: row.text,
        details: JSON.parse(row.details) as TaxOfficeMessageDetails,
        eventId: row.event_id,
        files: filesOf(db, row.id),
        status: row.status as TaxOfficeMessageStatus,
        transferTicket: row.transfer_ticket,
        serverProtocol: row.server_protocol,
        sentAt: row.sent_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
    };
}

export function getTaxOfficeMessage(db: LedgerDatabase, id: string): TaxOfficeMessage | null {
    const row = db.prepare('SELECT * FROM tax_office_messages WHERE id = ?').get(id) as unknown as
        | MessageRow
        | undefined;
    return row ? rowToMessage(db, row) : null;
}

/** Write a draft, new or in place of the one with the same id. */
export function putTaxOfficeMessage(db: LedgerDatabase, message: NewTaxOfficeMessage, at: string): TaxOfficeMessage {
    withTransaction(db, () => {
        db.prepare(
            `INSERT INTO tax_office_messages (id, entity_id, kind, period, type, subject, text, details, event_id,
                                              status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)
             ON CONFLICT(id) DO UPDATE SET entity_id = excluded.entity_id, kind = excluded.kind,
                 period = excluded.period, type = excluded.type, subject = excluded.subject, text = excluded.text,
                 details = excluded.details, event_id = excluded.event_id, updated_at = excluded.updated_at`,
        ).run(
            message.id,
            message.entityId,
            message.kind,
            message.period,
            message.type,
            message.subject ?? null,
            message.text ?? null,
            JSON.stringify(message.details),
            message.eventId ?? null,
            at,
            at,
        );
        db.prepare('DELETE FROM tax_office_message_files WHERE message_id = ?').run(message.id);
        const insert = db.prepare(
            `INSERT INTO tax_office_message_files (message_id, position, entity_id, document_ref, name, sha256, size)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
        );
        message.files.forEach((f, i) =>
            insert.run(message.id, i, message.entityId, f.documentRef, f.name, f.sha256, f.size),
        );
    });
    return getTaxOfficeMessage(db, message.id)!;
}

/** Where the transmission stands. Null when there is no such message. */
export function setTaxOfficeMessageState(
    db: LedgerDatabase,
    id: string,
    state: TaxOfficeMessageState,
    at: string,
): TaxOfficeMessage | null {
    db.prepare(
        `UPDATE tax_office_messages
         SET status = ?, transfer_ticket = ?, server_protocol = ?, sent_at = ?, updated_at = ? WHERE id = ?`,
    ).run(state.status, state.transferTicket ?? null, state.serverProtocol ?? null, state.sentAt ?? null, at, id);
    return getTaxOfficeMessage(db, id);
}

/** Messages, newest first; all given filters AND together. */
export function listTaxOfficeMessages(
    db: LedgerDatabase,
    opts: { entityId?: string; kind?: string; period?: string; status?: string } = {},
): TaxOfficeMessage[] {
    const clauses: string[] = [];
    const params: string[] = [];
    for (const [column, value] of [
        ['entity_id', opts.entityId],
        ['kind', opts.kind],
        ['period', opts.period],
        ['status', opts.status],
    ] as const) {
        if (!value) continue;
        clauses.push(`${column} = ?`);
        params.push(value);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
        .prepare(`SELECT * FROM tax_office_messages ${where} ORDER BY created_at DESC, id`)
        .all(...params) as unknown as MessageRow[];
    return rows.map((row) => rowToMessage(db, row));
}

/** Returns true if a row was removed. */
export function removeTaxOfficeMessage(db: LedgerDatabase, id: string): boolean {
    if (!getTaxOfficeMessage(db, id)) return false;
    withTransaction(db, () => {
        db.prepare('DELETE FROM tax_office_message_files WHERE message_id = ?').run(id);
        db.prepare('DELETE FROM tax_office_messages WHERE id = ?').run(id);
    });
    return true;
}
