/**
 * The assistant's approval queue, the app-side API (ADR 0008). The rows live in the ledger
 * (`assistant_approvals`); this module opens it per call like the other actions, expires stale
 * requests, and touches a signal file so the desktop notices a new request without polling.
 *
 * Nothing here executes a tool. The MCP child executes an approved generic call
 * (`frontends/mcp/approvals.ts`); the desktop dialog or the CLI completes a submission. This module
 * only moves rows between states.
 */

import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import {
    type ApprovalInput,
    type ApprovalRecord,
    type ApprovalStatus,
    type LedgerDatabase,
    claimApproval,
    completeApproval,
    decideApproval,
    enqueueApproval,
    expireApprovals,
    getApproval,
    ledgerDbPath,
    listApprovals,
    migrate,
    openLedger,
    withStoreWrites,
} from '@steuererklaerung/store';

import { userDataDir } from '../../paths.ts';

/**
 * How long a request waits for a decision: 24 hours, then it is `expired`. Long enough that someone
 * who was away over lunch finds it; short enough that a request from a session nobody remembers
 * cannot be approved days later against changed data.
 */
export const APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

/** Touched by the MCP child on every new request; the desktop watches it with a `Gio.FileMonitor`. */
export const APPROVAL_SIGNAL_FILE = 'assistant-approvals.signal';

export interface ApprovalStoreOptions {
    /** Defaults to the ledger; tests point it at a temp file. */
    dbPath?: string;
    /** Defaults to the app's data directory; tests point it at a temp file. */
    signalPath?: string;
    now?: () => Date;
}

export function approvalSignalPath(): string {
    return join(userDataDir(), APPROVAL_SIGNAL_FILE);
}

/** The queue belongs to this device, so it is written on a device that only holds a copy too. */
function withDb<T>(opts: ApprovalStoreOptions, fn: (db: LedgerDatabase) => T): T {
    return withStoreWrites(() => {
        const db = openLedger(opts.dbPath ?? ledgerDbPath());
        try {
            migrate(db);
            return fn(db);
        } finally {
            db.close();
        }
    });
}

const nowOf = (opts: ApprovalStoreOptions): Date => (opts.now ?? (() => new Date()))();

/** Move requests past their expiry to `expired`. Called before every read that decides anything. */
function expire(db: LedgerDatabase, opts: ApprovalStoreOptions): void {
    const now = nowOf(opts);
    expireApprovals(db, new Date(now.getTime() - APPROVAL_TTL_MS).toISOString(), now.toISOString());
}

/** Wake the desktop. A failure here must not lose the request — it is already in the ledger. */
export function touchApprovalSignal(path: string = approvalSignalPath(), id = '', now = new Date()): void {
    try {
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
        writeFileSync(path, `${now.toISOString()} ${id}\n`, { mode: 0o600 });
        chmodSync(path, 0o600);
    } catch (err) {
        console.error(`[approvals] signal not written: ${err instanceof Error ? err.message : err}`);
    }
}

/** Queue a request and wake the desktop. */
export function requestApproval(input: Omit<ApprovalInput, 'id'>, opts: ApprovalStoreOptions = {}): ApprovalRecord {
    const id = `apr_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const record = withDb(opts, (db) => {
        expire(db, opts);
        return enqueueApproval(db, { ...input, id }, nowOf(opts).toISOString());
    });
    touchApprovalSignal(opts.signalPath ?? approvalSignalPath(), id, nowOf(opts));
    return record;
}

export function getApprovalRequest(id: string, opts: ApprovalStoreOptions = {}): ApprovalRecord | null {
    return withDb(opts, (db) => {
        expire(db, opts);
        return getApproval(db, id);
    });
}

export function listApprovalRequests(status?: ApprovalStatus, opts: ApprovalStoreOptions = {}): ApprovalRecord[] {
    return withDb(opts, (db) => {
        expire(db, opts);
        return listApprovals(db, status);
    });
}

/** pending → approved | rejected. False when it was decided or expired in the meantime. */
export function decideApprovalRequest(
    id: string,
    decision: 'approved' | 'rejected',
    opts: ApprovalStoreOptions = {},
): boolean {
    return withDb(opts, (db) => {
        expire(db, opts);
        // A submission is approved by sending it, and sending needs the keystore PIN the person
        // types into the app's own dialog — so there is no bare "approve" for one, from anywhere.
        // A bank fetch is the same: it is approved by RUNNING it in the app, which answers the
        // bank's TAN inside that one call.
        if (decision === 'approved') {
            const kind = getApproval(db, id)?.kind;
            if (kind === 'submission') {
                throw new Error('A submission is approved by sending it: it needs the keystore PIN, asked by the app.');
            }
            if (kind === 'bank') {
                throw new Error('A bank fetch is approved by running it: the app asks for the TAN and makes the call.');
            }
        }
        return decideApproval(db, id, decision, nowOf(opts).toISOString());
    });
}

/** Claim a request for execution. Exactly one caller wins; `from` is where it must be. */
export function claimApprovalRequest(
    id: string,
    from: 'approved' | 'pending',
    opts: ApprovalStoreOptions = {},
): boolean {
    return withDb(opts, (db) => {
        expire(db, opts);
        return claimApproval(db, id, from, nowOf(opts).toISOString());
    });
}

export function completeApprovalRequest(
    id: string,
    status: 'executed' | 'failed',
    result: unknown,
    opts: ApprovalStoreOptions = {},
): boolean {
    return withDb(opts, (db) => completeApproval(db, id, status, result, nowOf(opts).toISOString()));
}

/** Pending requests, newest first — what the desktop dialog shows. */
export function pendingApprovals(opts: ApprovalStoreOptions = {}): ApprovalRecord[] {
    return listApprovalRequests('pending', opts);
}

/** Characters that show nothing or reorder the text around them. The line breaks are the layout's own. */
const HIDDEN_CHARACTERS = /(?!\n)[\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/**
 * The arguments of a request as the person reads them before deciding: complete, and with every
 * hidden character spelled out. Never shorten it. An approval covers what runs, so a cut text would
 * let an agent place what it wants to hide behind the cut.
 */
export function approvalArgsText(args: unknown): string {
    return JSON.stringify(args ?? {}, null, 2).replace(
        HIDDEN_CHARACTERS,
        (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`,
    );
}
