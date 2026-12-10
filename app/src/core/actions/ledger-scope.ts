/**
 * The one ledger helper every action uses (ADR 0006 step 1b).
 *
 * The implementation lives in the store package (`@steuererklaerung/store`), because the DMS
 * package needs it too — its built-in provider writes to the ledger as well, and a provider that
 * opened a db of its own would break the command layer's transaction just like an action would.
 * This module is the app-side name for it.
 *
 * Outside a scope the helper behaves exactly as the old per-module copies did: open the ledger at
 * `ledgerDbPath()`, migrate it, run the work, close it again. Inside a scope it runs on the scope's
 * db and does NOT close it — the scope's owner owns the db and the transaction.
 */

export { withLedger } from '@steuererklaerung/store';
