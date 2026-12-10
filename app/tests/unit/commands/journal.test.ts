/**
 * The command journal (ADR 0006, schema v29): the table, the migration onto an existing ledger
 * and the repo functions. A temp ledger throughout — no real data.
 */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    appendCommand,
    getCommandById,
    listCommands,
    maxCommandSeq,
    migrate,
    openLedger,
    schemaVersion,
    SCHEMA_VERSION,
    type LedgerDatabase,
} from '@steuererklaerung/store';

const AT = '2026-12-10T10:00:00.000Z';

function entry(over: Partial<Parameters<typeof appendCommand>[1]> = {}) {
    return {
        id: '0199a0f0-0000-7000-8000-000000000001',
        device: 'device-a',
        epoch: 0,
        action: 'invoices_draft_create',
        schema: 1,
        input: { entity: 'gbr' },
        origin: 'mcp' as const,
        status: 'accepted' as const,
        answer: { ok: true },
        createdAt: AT,
        ...over,
    };
}

export default async () => {
    await describe('command journal', async () => {
        let dir = '';
        let db: LedgerDatabase;

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'command-journal-'));
            db = openLedger(join(dir, 'ledger.db'));
            migrate(db);
        });
        afterEach(() => {
            db.close();
            rmSync(dir, { recursive: true, force: true });
        });

        await it('creates the table and records the schema version', async () => {
            expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
            const row = db
                .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'command_journal'`)
                .get();
            expect(row).not.toBe(null);
        });

        await it('migrates a v28 ledger onto the journal without losing the old rows', async () => {
            const old = openLedger(join(dir, 'old.db'));
            // A ledger that stopped at v28: the assistant's approval table exists, the journal does not.
            old.exec(`CREATE TABLE IF NOT EXISTS schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
            old.exec(`CREATE TABLE IF NOT EXISTS assistant_approvals (
                id TEXT PRIMARY KEY, created_at TEXT NOT NULL, session TEXT NOT NULL, kind TEXT NOT NULL,
                tool TEXT NOT NULL, args_json TEXT NOT NULL, summary TEXT NOT NULL, details_json TEXT,
                status TEXT NOT NULL DEFAULT 'pending', decided_at TEXT, result_json TEXT)`);
            old.prepare(`INSERT INTO schema_meta(key, value) VALUES('schema_version', '28')`).run();
            old.prepare(
                `INSERT INTO assistant_approvals (id, created_at, session, kind, tool, args_json, summary, status)
                 VALUES ('apr_1', ?, 's', 'generic', 'tool', '{}', 'Run it.', 'pending')`,
            ).run(AT);
            old.close();

            const migrated = openLedger(join(dir, 'old.db'));
            migrate(migrated);
            expect(schemaVersion(migrated)).toBe(SCHEMA_VERSION);
            // The old row is untouched…
            const approval = migrated
                .prepare(`SELECT status FROM assistant_approvals WHERE id = 'apr_1'`)
                .get() as { status: string };
            expect(approval.status).toBe('pending');
            // …and the journal is there and empty.
            expect(maxCommandSeq(migrated)).toBe(0);
            migrated.close();
        });

        await it('appends a command and reads it back by id', async () => {
            const stored = appendCommand(db, entry(), AT);
            expect(stored.seq).toBe(1);
            expect(stored.id).toBe(entry().id);
            expect(stored.action).toBe('invoices_draft_create');
            expect(stored.status).toBe('accepted');
            expect(stored.epoch).toBe(0);
            expect(stored.baseSeq).toBe(null);
            expect(stored.origin).toBe('mcp');
            expect(stored.input).toStrictEqual({ entity: 'gbr' });
            expect(stored.answer).toStrictEqual({ ok: true });
            expect(stored.createdAt).toBe(AT);
            expect(stored.appliedAt).toBe(AT);

            const found = getCommandById(db, entry().id);
            expect(found).not.toBe(null);
            expect(found?.seq).toBe(1);
            expect(found?.input).toStrictEqual({ entity: 'gbr' });
        });

        await it('returns null for an id the journal never saw', async () => {
            expect(getCommandById(db, '0199a0f0-0000-7000-8000-0000000000ff')).toBe(null);
        });

        await it('lists the journal oldest first and pages by the journal position', async () => {
            appendCommand(db, entry({ id: 'id-1' }), AT);
            appendCommand(db, entry({ id: 'id-2' }), AT);
            appendCommand(db, entry({ id: 'id-3' }), AT);

            expect(listCommands(db).map((e) => e.id)).toStrictEqual(['id-1', 'id-2', 'id-3']);
            expect(listCommands(db, { afterSeq: 1 }).map((e) => e.id)).toStrictEqual(['id-2', 'id-3']);
            expect(listCommands(db, { limit: 2 }).map((e) => e.id)).toStrictEqual(['id-1', 'id-2']);
            expect(maxCommandSeq(db)).toBe(3);
        });

        await it('refuses the same command id twice', async () => {
            appendCommand(db, entry({ id: 'id-1' }), AT);
            let failed = false;
            try {
                appendCommand(db, entry({ id: 'id-1' }), AT);
            } catch {
                failed = true;
            }
            expect(failed).toBe(true);
            expect(maxCommandSeq(db)).toBe(1);
        });
    });
};
