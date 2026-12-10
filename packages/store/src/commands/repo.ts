/**
 * The command journal on the SQLite `command_journal` table (schema v29, ADR 0006). Pure data
 * layer: every function takes the caller's timestamps, and the caller decides the journal
 * position (the `seq` comes from the table's AUTOINCREMENT).
 *
 * The journal is APPEND-ONLY: a row is written once and never changed. That is what makes it the
 * trail ADR 0006 point 5 asks for — a lost-update story cannot be rewritten afterwards.
 */

import type { LedgerDatabase } from "../ledger/db.ts";
import type { CommandJournalEntry, CommandJournalInput, CommandOrigin, CommandStatus } from "./types.ts";

interface CommandRow {
  seq: number;
  id: string;
  device: string;
  epoch: number;
  base_seq: number | null;
  action: string;
  schema: number;
  input_json: string;
  origin: string;
  status: string;
  answer_json: string | null;
  created_at: string;
  applied_at: string;
}

function parse(json: string | null): unknown {
  if (json == null) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function toEntry(row: CommandRow): CommandJournalEntry {
  return {
    seq: row.seq,
    id: row.id,
    device: row.device,
    epoch: row.epoch,
    baseSeq: row.base_seq,
    action: row.action,
    schema: row.schema,
    input: parse(row.input_json),
    origin: row.origin as CommandOrigin,
    status: row.status as CommandStatus,
    answer: parse(row.answer_json),
    createdAt: row.created_at,
    appliedAt: row.applied_at,
  };
}

/**
 * Append one command to the journal and return the stored row.
 *
 * The id is UNIQUE in the schema, so a command that is journalled twice fails here rather than
 * producing a second row — the guard behind the idempotency check the command layer does first.
 */
export function appendCommand(
  db: LedgerDatabase,
  input: CommandJournalInput,
  appliedAt: string,
): CommandJournalEntry {
  db.prepare(
    `INSERT INTO command_journal (id, device, epoch, base_seq, action, schema, input_json, origin, status, answer_json, created_at, applied_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    input.id,
    input.device,
    input.epoch,
    input.baseSeq ?? null,
    input.action,
    input.schema,
    JSON.stringify(input.input ?? {}),
    input.origin,
    input.status,
    input.answer === undefined ? null : JSON.stringify(input.answer),
    input.createdAt,
    appliedAt,
  );
  const entry = getCommandById(db, input.id);
  if (!entry) throw new Error(`command ${input.id} was not stored`);
  return entry;
}

/** One command by its id, or `null` when the journal has never seen it. */
export function getCommandById(db: LedgerDatabase, id: string): CommandJournalEntry | null {
  const row = db.prepare(`SELECT * FROM command_journal WHERE id = ?`).get(id) as CommandRow | undefined;
  return row ? toEntry(row) : null;
}

/**
 * The journal, oldest first, paged by the journal position.
 *
 * `afterSeq` skips the rows up to and including that position — the caller pages forward through
 * a journal it has already read. `limit` caps the rows read at once.
 */
export function listCommands(
  db: LedgerDatabase,
  opts: { afterSeq?: number; limit?: number } = {},
): CommandJournalEntry[] {
  const after = opts.afterSeq ?? 0;
  const limit = opts.limit ?? 100;
  const rows = db
    .prepare(`SELECT * FROM command_journal WHERE seq > ? ORDER BY seq LIMIT ?`)
    .all(after, limit) as unknown as CommandRow[];
  return rows.map(toEntry);
}

/** The last journal position — where the next command will land. 0 on an empty journal. */
export function maxCommandSeq(db: LedgerDatabase): number {
  const row = db.prepare(`SELECT MAX(seq) AS seq FROM command_journal`).get() as { seq: number | null } | undefined;
  return row?.seq ?? 0;
}
