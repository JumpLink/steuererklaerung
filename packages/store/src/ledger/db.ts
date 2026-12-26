/**
 * Open the SQLite ledger via the built-in `node:sqlite`. Under GJS this module
 * is supplied by gjsify's `@gjsify/sqlite`, so the same `DatabaseSync` code runs
 * on GJS and Node — no runtime abstraction.
 */

import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { ledgerDbPath } from './path.ts';
import { storeIsReadOnly } from './read-only.ts';

export type LedgerDatabase = DatabaseSync;

/**
 * How long a writer waits for a competing one before giving up, in milliseconds.
 *
 * WAL lets readers and one writer run concurrently, but two WRITERS still serialise — and without
 * `busy_timeout` SQLite does not wait at all: the second one gets `SQLITE_BUSY` on the spot. This
 * ledger genuinely has several processes on it: `.mcp.json` keeps an MCP server resident on the
 * same `ledger.db` while the CLI, the web UI and the native app all write to it. Five seconds is
 * far longer than any write here takes and short enough that a real deadlock still surfaces.
 */
const BUSY_TIMEOUT_MS = 5_000;

/** @param waitMs how long this connection waits for another program, from opening on. */
export function openLedger(path: string, waitMs: number = BUSY_TIMEOUT_MS): DatabaseSync {
  // sqlite creates the file, never its folder: on a fresh install (nothing synced yet, so nothing
  // made the store dir) it fails with "unable to open database file".
  if (path !== ':memory:' && !path.startsWith('file:')) mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    // The timeout comes FIRST: switching to WAL needs the lock as well, and without a timeout opening
    // the ledger fails on the spot with "database is locked" while another program writes.
    db.exec(`PRAGMA busy_timeout = ${waitMs};`);
    // WAL + FK enforcement; WAL is a no-op for in-memory DBs (tests).
    db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    if (path === ledgerDbPath() && storeIsReadOnly()) db.exec('PRAGMA query_only = ON;');
  } catch (err) {
    db.close();
    throw err;
  }
  return db;
}

/**
 * Whether a transaction is open on `db`.
 *
 * `db.isTransaction` asks SQLite itself (`sqlite3_get_autocommit()`), which is the only answer that
 * is right: the SQL text cannot tell a `BEGIN` from a `SAVEPOINT` from a `CREATE TRIGGER … BEGIN
 * … END`. The property exists on `node:sqlite` and on gjsify's `@gjsify/sqlite` alike.
 *
 * A host WITHOUT the property gets the fallback: the transactions this module opened itself are
 * counted. The count cannot see a transaction somebody else opened — but "cannot tell" must not
 * answer "no", because a nested `BEGIN` is rejected by SQLite with "cannot start a transaction
 * within a transaction", and a savepoint inside somebody else's transaction is harmless.
 */
function inTransaction(db: DatabaseSync): boolean {
  const flag = (db as { isTransaction?: unknown }).isTransaction;
  if (typeof flag === 'boolean') return flag;
  return ownTransactionDepth(db) > 0;
}

/**
 * The transactions THIS module has open on `db` — the fallback for a host without
 * `db.isTransaction`. A WeakMap, so a closed db's entry disappears with the db.
 */
const ownTransactions = new WeakMap<object, number>();

/** How many transactions this module has open on `db`. */
function ownTransactionDepth(db: DatabaseSync): number {
  return ownTransactions.get(db) ?? 0;
}

/** Remember that this module opened a transaction on `db` (or that it ended). */
function setOwnTransactionDepth(db: DatabaseSync, depth: number): void {
  if (depth <= 0) {
    ownTransactions.delete(db);
    return;
  }
  ownTransactions.set(db, depth);
}

/**
 * Run `fn` inside a transaction, rolling back on throw.
 *
 * NESTING IS SUPPORTED: a call inside an open transaction runs as a SAVEPOINT, so an inner failure
 * discards only the inner writes and the outer transaction stays alive. The outermost call is the
 * real `BEGIN`/`COMMIT`; every nested one is `SAVEPOINT`/`RELEASE`/`ROLLBACK TO`.
 *
 * The nesting is decided by SQLite, not by a counter: `db.isTransaction` tells whether a
 * transaction is open, so a transaction started by somebody else (or by an action that opened its
 * own) is still seen from the inside.
 */
export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  if (inTransaction(db)) {
    // A nested transaction is a savepoint: it rolls back only its own writes.
    const name = `sp_${savepointCounter++}`;
    db.exec(`SAVEPOINT ${name}`);
    try {
      const result = fn();
      db.exec(`RELEASE ${name}`);
      return result;
    } catch (e) {
      db.exec(`ROLLBACK TO ${name}`);
      db.exec(`RELEASE ${name}`);
      throw e;
    }
  }
  db.exec('BEGIN');
  setOwnTransactionDepth(db, ownTransactionDepth(db) + 1);
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    setOwnTransactionDepth(db, ownTransactionDepth(db) - 1);
  }
}

/**
 * The async twin of {@link withTransaction}: the same nesting rules, but the body may await.
 *
 * The nesting decision is taken ONCE, before the first await, because the body may suspend between
 * the `BEGIN` and the `COMMIT` — and a second call that arrives in that window must still see the
 * transaction as open.
 */
export async function withTransactionAsync<T>(db: DatabaseSync, fn: () => Promise<T> | T): Promise<T> {
  if (inTransaction(db)) {
    const name = `sp_${savepointCounter++}`;
    db.exec(`SAVEPOINT ${name}`);
    try {
      const result = await fn();
      db.exec(`RELEASE ${name}`);
      return result;
    } catch (e) {
      db.exec(`ROLLBACK TO ${name}`);
      db.exec(`RELEASE ${name}`);
      throw e;
    }
  }
  db.exec('BEGIN');
  setOwnTransactionDepth(db, ownTransactionDepth(db) + 1);
  try {
    const result = await fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    setOwnTransactionDepth(db, ownTransactionDepth(db) - 1);
  }
}

/** Savepoint names must be unique per open transaction; a counter is enough for this. */
let savepointCounter = 0;

/**
 * The ledger db the current scope owns, if any.
 *
 * The scope is a module-level variable, NOT an AsyncLocalStorage: gjsify's AsyncLocalStorage does
 * not propagate across an `await` (gjsify/gjsify#2818), so an async action would lose the scope
 * halfway through. The command layer therefore SERIALISES commands — only one runs at a time — and
 * the scope is valid for the whole run of that one command.
 */
let scopeDb: LedgerDatabase | null = null;

/**
 * Run `fn` with `db` as the ambient ledger scope: every `withLedger`-style helper inside it uses
 * this db instead of opening (and closing) one of its own.
 *
 * The scope does NOT close the db — the owner that opened it closes it. That is what lets an
 * action and the command journal share one db and one transaction.
 *
 * An ASYNC `fn` keeps the scope until its promise settles: the scope is restored when the promise
 * resolves or rejects, not when `fn` returns. That is the whole point of the module-level scope
 * instead of an AsyncLocalStorage — gjsify's does not survive an `await` (gjsify/gjsify#2818), so
 * an async action would otherwise lose the db halfway through. It is safe only because the command
 * layer serialises commands: no second command can observe the scope while it is set.
 */
export function withLedgerScope<T>(db: LedgerDatabase, fn: () => T): T {
  const previous = scopeDb;
  scopeDb = db;
  try {
    const result = fn();
    if (isPromise(result)) {
      return result.then(
        (value) => {
          scopeDb = previous;
          return value;
        },
        (err) => {
          scopeDb = previous;
          throw err;
        },
      ) as T;
    }
    scopeDb = previous;
    return result;
  } catch (err) {
    scopeDb = previous;
    throw err;
  }
}

/** Whether `value` is a thenable — the only thing an async scope has to wait for. */
function isPromise(value: unknown): value is Promise<unknown> {
  return typeof (value as { then?: unknown } | null | undefined)?.then === 'function';
}

/** The ambient ledger scope's db, or `null` when no scope is set. */
export function currentLedgerScope(): LedgerDatabase | null {
  return scopeDb;
}
