/**
 * The row hash — what a command compares the row it read against the row it wants to change
 * (ADR 0006 point 7, step 1c).
 *
 * A device reads a row, decides what to change, and sends the change. Between the read and the
 * write somebody else may have changed the same row. The hash closes that gap: the device sends
 * the hash it saw, and the primary refuses the write when the row no longer hashes to it.
 *
 * ## What is hashed
 *
 * The CANONICAL JSON of the row: its columns in the order `PRAGMA table_info` reports them (the
 * table's own order, so the hash does not depend on how the caller happens to spell the column
 * list), with the RAW stored values (not the camelCased objects the presenters build). The hash
 * is the sha256 of that JSON, hex.
 *
 * Hashing the raw row and not the presented one matters: the presenter drops columns it does not
 * model, adds derived fields and renames the rest. A hash over the presented row would change
 * when a presenter changes, and would miss a change in a column the presenter drops.
 *
 * ## The tables
 *
 * Only tables in {@link HASHABLE_TABLES} can be hashed. The list is the ALLOW-LIST: a table
 * outside it is an error, not an empty hash — a precondition on an unknown table must not pass
 * silently. The list grows as the read tools that expose a hash grow; a table that no tool reads
 * has no hash to send.
 *
 * ## A missing row
 *
 * A row that does not exist hashes to `null` — and `null` is a MEANINGFUL value, not "no
 * expectation": it says "the row must not exist yet". That is the precondition for a create: an
 * agent that read nothing must not overwrite a row somebody else created in the meantime.
 */

import { createHash } from 'node:crypto';

import type { LedgerDatabase } from '../ledger/db.ts';

/**
 * The tables whose rows can be hashed, with the columns that identify a row.
 *
 * The key columns are the table's PRIMARY KEY. Most are keyed by `id`;
 * `filings` has the composite key (entity_id, kind, period) — a filing is the registration of
 * one declaration of one entity for one period.
 */
export const HASHABLE_TABLES: Readonly<Record<string, readonly string[]>> = {
    contacts: ['id'],
    contracts: ['id'],
    filings: ['entity_id', 'kind', 'period'],
    invoices: ['id'],
    time_entries: ['id'],
};

/** The key columns of a hashable table, or `null` when the table is not hashable. */
export function hashableKeyColumns(table: string): readonly string[] | null {
    return Object.prototype.hasOwnProperty.call(HASHABLE_TABLES, table) ? HASHABLE_TABLES[table] : null;
}

/** A row's key: one column, or several for a composite key. */
export type RowKey = string | Record<string, string | number>;

/**
 * The row a precondition names.
 *
 * `null` = the row does not exist (yet) — the precondition "the row must not exist".
 */
export interface RowState {
    /** The hash of the row, or `null` when there is no row. */
    hash: string | null;
    /** The row's raw values, or `null` when there is no row. */
    row: Record<string, unknown> | null;
}

/** The error a precondition on an unknown table raises. */
export class UnknownHashableTableError extends Error {
    constructor(table: string) {
        super(
            `The table ${table} cannot be hashed: only ${Object.keys(HASHABLE_TABLES).join(', ')} have a row hash. ` +
                'Add the table to HASHABLE_TABLES once a read tool exposes its hash.',
        );
        this.name = 'UnknownHashableTableError';
    }
}

/**
 * The key columns' values of a row, read from a key given as an object or as a single value.
 *
 * A single value fills the FIRST key column — the common case (`contacts.id`, `contracts.id`).
 * An object must name every key column; a missing or unknown column is an error, because a
 * silently wrong key would hash the wrong row.
 */
function keyValues(table: string, key: RowKey): Record<string, string | number> {
    const columns = hashableKeyColumns(table);
    if (!columns) throw new UnknownHashableTableError(table);
    if (typeof key !== 'object' || key === null) {
        if (columns.length !== 1) {
            throw new Error(
                `The table ${table} has a composite key (${columns.join(', ')}); a precondition must name all of them.`,
            );
        }
        return { [columns[0]]: key };
    }
    const values: Record<string, string | number> = {};
    for (const column of columns) {
        const value = key[column];
        if (value === undefined || value === null) {
            throw new Error(`The precondition for ${table} is missing the key column ${column}.`);
        }
        if (typeof value !== 'string' && typeof value !== 'number') {
            throw new Error(`The key column ${column} of ${table} must be a string or a number.`);
        }
        values[column] = value;
    }
    return values;
}

/** The WHERE clause and the parameters for a key. */
function keyWhere(table: string, key: RowKey): { clause: string; params: (string | number)[] } {
    const values = keyValues(table, key);
    const columns = Object.keys(values);
    const clause = columns.map((column) => `${column} = ?`).join(' AND ');
    return { clause, params: columns.map((column) => values[column]) };
}

/**
 * The row's raw values, in the table's own column order.
 *
 * `PRAGMA table_info` reports the columns in the order the table was created, so the JSON is the
 * same for every reader — that is what makes the hash comparable.
 */
function readRow(db: LedgerDatabase, table: string, key: RowKey): Record<string, unknown> | null {
    const { clause, params } = keyWhere(table, key);
    const info = db.prepare(`PRAGMA table_info(${table})`).all() as unknown as {
        name: string;
    }[];
    if (!info.length) throw new UnknownHashableTableError(table);
    const row = db.prepare(`SELECT * FROM ${table} WHERE ${clause}`).get(...params) as
        | Record<string, unknown>
        | undefined;
    if (!row) return null;
    // Rebuild the row in the table's column order: `SELECT *` returns the columns in the table's
    // order too, but spelling it out keeps the hash independent of that promise.
    const ordered: Record<string, unknown> = {};
    for (const column of info) ordered[column.name] = row[column.name] ?? null;
    return ordered;
}

/**
 * The canonical JSON of a row: its columns in `PRAGMA table_info` order, raw stored values.
 *
 * `JSON.stringify` on a plain object keeps the insertion order of the keys, so the canonical form
 * is the object's own JSON — no sorting, no re-mapping.
 */
export function canonicalRowJson(row: Record<string, unknown>): string {
    return JSON.stringify(row);
}

/** The sha256 of a string, hex. */
function sha256(text: string): string {
    return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * The hash of a row that was ALREADY read — the row's own values, in the table's column order.
 *
 * This is the same hash {@link rowHash} returns, without the second query: a list that read its
 * rows with `SELECT *` already has the values, in the order `PRAGMA table_info` reports them.
 *
 * The caller is responsible for the order: `SELECT *` returns the columns in the table's order,
 * which is the order the table was created in — the same order `PRAGMA table_info` reports.
 */
export function hashRow(row: Record<string, unknown>): string {
    return sha256(canonicalRowJson(row));
}

/**
 * The hash of a row, or `null` when there is no row.
 *
 * The same row always hashes the same; any change to any column changes the hash.
 */
export function rowHash(db: LedgerDatabase, table: string, key: RowKey): string | null {
    const row = readRow(db, table, key);
    return row ? hashRow(row) : null;
}

/**
 * The row's hash AND the row itself — what a conflict answer carries.
 *
 * The current row travels with the conflict, so the caller can see WHAT changed instead of
 * guessing from a hash.
 */
export function rowState(db: LedgerDatabase, table: string, key: RowKey): RowState {
    const row = readRow(db, table, key);
    return { hash: row ? hashRow(row) : null, row };
}
