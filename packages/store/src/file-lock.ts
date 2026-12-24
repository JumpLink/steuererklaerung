/**
 * One writer at a time for a file that is read, changed and written back as a whole.
 *
 * The app, the CLI, the MCP server and `steuer serve` run beside each other. Without a lock two of
 * them read the same content, and the later write takes back what the earlier one changed.
 *
 * The lock is SQLite's own lock on an empty file: the operating system holds it and drops it when the
 * process ends, so a crash leaves nothing behind. Waiting is SQLite's too, because the callers are
 * synchronous and cannot sleep.
 */

import { existsSync, mkdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** Far longer than any of these writes takes. */
const WAIT_MS = 10_000;

/** The locks this process holds. A write inside a write must not wait for itself. */
const held = new Set<string>();

export class FileLockedError extends Error {
  readonly detail = { code: 'file-locked' };
  constructor(path: string) {
    super(`Another program is changing ${path} right now. Try again in a moment.`);
    this.name = 'FileLockedError';
  }
}

/** The lock file of `path`: hidden, in the same folder, so every program that sees the file sees it. */
function lockFileOf(path: string): string {
  return join(dirname(path), `.${basename(path).replace(/^\./, '')}.lock`);
}

/**
 * Run `fn` while no other program changes `path`. `fn` reads the file anew, changes it and writes it.
 * It is synchronous on purpose: nobody may wait for a network or a person while holding the lock.
 */
export function withFileLock<T>(path: string, fn: () => T, waitMs: number = WAIT_MS): T {
  const lock = lockFileOf(path);
  if (held.has(lock)) return fn();
  if (!existsSync(dirname(lock))) mkdirSync(dirname(lock), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(lock);
  try {
    try {
      db.exec(`PRAGMA busy_timeout = ${waitMs};`);
      db.exec('BEGIN IMMEDIATE');
    } catch (err) {
      if (/locked|busy/i.test(String(err))) throw new FileLockedError(path);
      throw err;
    }
    held.add(lock);
    try {
      return fn();
    } finally {
      held.delete(lock);
      db.exec('ROLLBACK');
    }
  } finally {
    db.close();
  }
}
