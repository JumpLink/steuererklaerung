/**
 * The ONE ledger helper every write path uses (ADR 0006 step 1b).
 *
 * Until now each action module carried its own copy of the same three lines: open the ledger at
 * `ledgerDbPath()`, migrate it, hand the db to the work, close it again. Sixteen copies of one
 * helper is sixteen chances to forget the close — and, once the command layer needs the action's
 * writes and the journal row in ONE transaction, sixteen chances to open a second db behind the
 * command's back. A second db means a second transaction, and the change and the journal row land
 * in different places again.
 *
 * So there is one helper now, and it is SCOPE-AWARE:
 *
 *   - Outside a scope it behaves exactly as the old copies did: open, migrate, run, close.
 *   - Inside a scope ({@link withLedgerScope}) it runs on the scope's db and does NOT close it.
 *     The scope's owner owns the db and the transaction.
 *
 * The scope is a module-level variable, not an AsyncLocalStorage: gjsify's AsyncLocalStorage does
 * not propagate across an `await` (gjsify/gjsify#2818), so an async action would lose the scope
 * halfway through. It is safe because the command layer serialises commands — only one runs at a
 * time, so no other command can observe the scope while it is set.
 */

import { currentLedgerScope } from "./db.ts";
import { migrate } from "./schema.ts";
import { ledgerDbPath } from "./path.ts";
import { openLedger, type LedgerDatabase } from "./db.ts";

/**
 * Run `fn` against the ledger.
 *
 * With a scope set: the scope's db, no close. Without: the app's own ledger, opened, migrated and
 * closed again.
 */
export function withLedger<T>(fn: (db: LedgerDatabase) => T): T {
  const scoped = currentLedgerScope();
  if (scoped) return fn(scoped);
  const db = openLedger(ledgerDbPath());
  try {
    migrate(db);
    return fn(db);
  } finally {
    db.close();
  }
}
