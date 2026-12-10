/**
 * The approval queue on the SQLite `assistant_approvals` table (schema v28, ADR 0008). Pure data
 * layer: every function takes the caller's timestamp. Transitions are conditional updates, so two
 * processes (the MCP child and the app) cannot both decide or both execute the same request.
 */

import type { LedgerDatabase } from "../ledger/db.ts";
import type { ApprovalInput, ApprovalKind, ApprovalRecord, ApprovalStatus } from "./types.ts";

interface ApprovalRow {
  id: string;
  created_at: string;
  session: string;
  kind: string;
  tool: string;
  args_json: string;
  summary: string;
  details_json: string | null;
  status: string;
  decided_at: string | null;
  result_json: string | null;
}

function parse(json: string | null): unknown {
  if (json == null) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function toRecord(row: ApprovalRow): ApprovalRecord {
  return {
    id: row.id,
    createdAt: row.created_at,
    session: row.session,
    kind: row.kind as ApprovalKind,
    tool: row.tool,
    args: parse(row.args_json),
    summary: row.summary,
    details: parse(row.details_json),
    status: row.status as ApprovalStatus,
    decidedAt: row.decided_at,
    result: parse(row.result_json),
  };
}

export function enqueueApproval(db: LedgerDatabase, input: ApprovalInput, at: string): ApprovalRecord {
  db.prepare(
    `INSERT INTO assistant_approvals (id, created_at, session, kind, tool, args_json, summary, details_json, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
  ).run(
    input.id,
    at,
    input.session,
    input.kind,
    input.tool,
    JSON.stringify(input.args ?? {}),
    input.summary,
    input.details === undefined ? null : JSON.stringify(input.details),
  );
  const record = getApproval(db, input.id);
  if (!record) throw new Error(`approval ${input.id} was not stored`);
  return record;
}

export function getApproval(db: LedgerDatabase, id: string): ApprovalRecord | null {
  const row = db.prepare(`SELECT * FROM assistant_approvals WHERE id = ?`).get(id) as ApprovalRow | undefined;
  return row ? toRecord(row) : null;
}

/** Newest first; narrowed to one status when given. */
export function listApprovals(db: LedgerDatabase, status?: ApprovalStatus): ApprovalRecord[] {
  const rows = (
    status
      ? db.prepare(`SELECT * FROM assistant_approvals WHERE status = ? ORDER BY created_at DESC, id`).all(status)
      : db.prepare(`SELECT * FROM assistant_approvals ORDER BY created_at DESC, id`).all()
  ) as unknown as ApprovalRow[];
  return rows.map(toRecord);
}

/** pending → approved | rejected. False when the request is no longer pending (decided or expired). */
export function decideApproval(db: LedgerDatabase, id: string, decision: "approved" | "rejected", at: string): boolean {
  const res = db
    .prepare(`UPDATE assistant_approvals SET status = ?, decided_at = ? WHERE id = ? AND status = 'pending'`)
    .run(decision, at, id);
  return Number(res.changes) === 1;
}

/**
 * Claim a request for execution: approved (generic) or pending (a submission the dialog is about to
 * send) → running. Exactly one caller wins.
 */
export function claimApproval(db: LedgerDatabase, id: string, from: "approved" | "pending", at: string): boolean {
  const res = db
    .prepare(`UPDATE assistant_approvals SET status = 'running', decided_at = COALESCE(decided_at, ?) WHERE id = ? AND status = ?`)
    .run(at, id, from);
  return Number(res.changes) === 1;
}

/** running → executed | failed, with the outcome. */
export function completeApproval(
  db: LedgerDatabase,
  id: string,
  status: "executed" | "failed",
  result: unknown,
  at: string,
): boolean {
  const res = db
    .prepare(
      `UPDATE assistant_approvals SET status = ?, result_json = ?, decided_at = COALESCE(decided_at, ?) WHERE id = ? AND status = 'running'`,
    )
    .run(status, JSON.stringify(result ?? null), at, id);
  return Number(res.changes) === 1;
}

/** pending requests created before `cutoff` → expired. Returns how many. */
export function expireApprovals(db: LedgerDatabase, cutoff: string, at: string): number {
  const res = db
    .prepare(`UPDATE assistant_approvals SET status = 'expired', decided_at = ? WHERE status = 'pending' AND created_at < ?`)
    .run(at, cutoff);
  return Number(res.changes);
}
