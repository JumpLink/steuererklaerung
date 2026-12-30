import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Point the NDJSON store and the ledger DB at a throwaway directory for the WHOLE test run.
 *
 * Imported first by `tests/test.mts`. A test that sends mail, logs an invoice or writes a contact
 * goes through `ledgerDbPath()`, which without an override resolves to the user's real
 * `transactions-data/ledger.db` — a missing per-test override once left a fixture invoice
 * (`inv-1`, `RE/0001`) in the real ledger. Individual tests still set their own directory and
 * restore THIS one afterwards, never the real path.
 *
 * The XDG roots go with it: the approval signal file and the device id are written under
 * `userDataDir()`, and a test run once touched the real `assistant-approvals.signal`, which a running
 * desktop app watches. With the config root moved too, no test reads the person's own settings.
 *
 * `ERIC_HOME` names a folder that does not exist: a checkout may hold a real ERiC in `elster/runtime`, and the first
 * test that asks for its status would load it for the whole process.
 */
const sandbox = mkdtempSync(join(tmpdir(), 'steuer-test-'));

process.env.TRANSACTIONS_DATA_DIR = join(sandbox, 'transactions-data');
process.env.LEDGER_DB_PATH = join(sandbox, 'ledger.db');
process.env.XDG_DATA_HOME = join(sandbox, 'xdg-data');
process.env.XDG_CONFIG_HOME = join(sandbox, 'xdg-config');
process.env.ERIC_HOME = join(sandbox, 'no-eric');

export const TEST_SANDBOX = sandbox;
