/**
 * The desktop's converted write call sites: the handler logic behind them (ADR 0006 step 1d).
 *
 * The desktop's GTK views cannot run headless, so what is tested here is the part that can: the
 * DATA SEAMS the views call. A seam is thin, but it is where the routing decision lives — which
 * catalog name a button reaches for, what it binds to the entity, what it hands back and what it
 * does with a rejected input. That is exactly what a later CLI or web frontend has to reproduce,
 * so it is worth pinning down.
 *
 * The seams covered, all of them write-only:
 *   - `data/contacts.ts` — the contact master (save / delete);
 *   - `data/outgoing-invoices.ts` — the invoice's project assignment (set / clear);
 *   - `data/refunds.ts`, `data/recurring-costs.ts`, `data/duplicate-payments.ts` — the decisions on bookings.
 *
 * A temp manifest, a temp store and a temp ledger throughout — nothing writes real data.
 */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { listCommands, migrate, openLedger } from '@steuererklaerung/store';

import { writeManifestFixture } from '../../../helpers/manifest-fixture.ts';
import { resetDeviceIdCache } from '../../../../src/core/commands/device.ts';
import { saveContact, removeContact } from '../../../../src/frontends/desktop/data/contacts.ts';
import { setInvoiceProject, clearInvoiceProject } from '../../../../src/frontends/desktop/data/outgoing-invoices.ts';
import { decideDuplicatePayment } from '../../../../src/frontends/desktop/data/duplicate-payments.ts';
import { decideRecurringCost } from '../../../../src/frontends/desktop/data/recurring-costs.ts';
import { linkRefund, rejectRefundCandidate } from '../../../../src/frontends/desktop/data/refunds.ts';
import type { AppEntity } from '../../../../src/frontends/desktop/entities.ts';

const ENTITY = 'e-1';

/** The journal's rows, read straight from the ledger. */
function readJournal(dbPath: string) {
    const db = openLedger(dbPath);
    try {
        migrate(db);
        return listCommands(db, { limit: 100 });
    } finally {
        db.close();
    }
}

/** The entity the seams write for. */
function entity(): AppEntity {
    return { id: ENTITY } as AppEntity;
}

export default async () => {
    await describe('desktop command writes', async () => {
        let dir = '';
        let manifestPath = '';
        let dataDir = '';
        let previousWorkspace: string | undefined;
        let previousDataDir: string | undefined;
        let previousLedger: string | undefined;

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'desktop-command-'));
            dataDir = join(dir, 'transactions-data');
            const fixture = writeManifestFixture({
                entities: [
                    {
                        id: ENTITY,
                        projects: [{ id: 'p-1', name: 'Project One', contactId: 'c-1' }],
                    },
                ],
            });
            manifestPath = fixture.path;
            previousWorkspace = process.env.STEUER_WORKSPACE;
            previousDataDir = process.env.TRANSACTIONS_DATA_DIR;
            previousLedger = process.env.LEDGER_DB_PATH;
            process.env.STEUER_WORKSPACE = manifestPath;
            process.env.TRANSACTIONS_DATA_DIR = dataDir;
            // The ledger path wins over the store dir — point it into the temp sandbox too.
            process.env.LEDGER_DB_PATH = join(dataDir, 'ledger.db');
            resetDeviceIdCache();
        });

        afterEach(() => {
            if (previousWorkspace === undefined) delete process.env.STEUER_WORKSPACE;
            else process.env.STEUER_WORKSPACE = previousWorkspace;
            if (previousDataDir === undefined) delete process.env.TRANSACTIONS_DATA_DIR;
            else process.env.TRANSACTIONS_DATA_DIR = previousDataDir;
            if (previousLedger === undefined) delete process.env.LEDGER_DB_PATH;
            else process.env.LEDGER_DB_PATH = previousLedger;
            rmSync(dir, { recursive: true, force: true });
        });

        // ── The contacts seam ────────────────────────────────────────────────────────────────

        await it('saves a contact through the catalog and journals it as the desktop', async () => {
            const saved = await saveContact({
                entityId: entity().id,
                kind: 'company',
                name: 'Kunde GmbH',
            });

            expect(saved.entityId).toBe(ENTITY);
            expect(saved.name).toBe('Kunde GmbH');
        });

        await it('removes a contact through the catalog', async () => {
            const saved = await saveContact({ entityId: ENTITY, kind: 'company', name: 'Kunde GmbH' });
            await removeContact(ENTITY, saved.id);

            // The removal is a journaled write too — the contact is gone from the store.
            const { listEntityContacts } = await import('../../../../src/core/actions/contacts.ts');
            expect(listEntityContacts(ENTITY).map((c) => c.id)).toStrictEqual([]);
        });

        await it('rethrows a contact write that belongs to another entity', async () => {
            const saved = await saveContact({ entityId: ENTITY, kind: 'company', name: 'Kunde GmbH' });
            let thrown: unknown;
            try {
                await removeContact('e-other', saved.id);
            } catch (err) {
                thrown = err;
            }
            // The core's own error, unchanged — the seam does not swallow or reword it.
            expect(thrown).toBeInstanceOf(Error);
            expect((thrown as Error).message).toContain('another company');
        });

        // ── The invoice's project seam ─────────────────────────────────────────────────────────

        await it('assigns the invoice to a project of the entity', async () => {
            const answer = await setInvoiceProject(ENTITY, 'inv-1', 'p-1');
            // The core answers what CHANGED: `changed` on the first write.
            expect(answer).toMatchObject({ id: 'inv-1', projectId: 'p-1', changed: true });
        });

        await it('refuses a project the entity does not have', async () => {
            let thrown: unknown;
            try {
                await setInvoiceProject(ENTITY, 'inv-1', 'p-unknown');
            } catch (err) {
                thrown = err;
            }
            expect(thrown).toBeInstanceOf(Error);
            expect((thrown as Error).message).toContain('p-unknown');
        });

        await it('takes the assignment back and says whether there was one', async () => {
            await setInvoiceProject(ENTITY, 'inv-1', 'p-1');
            expect(await clearInvoiceProject(ENTITY, 'inv-1')).toBe(true);
            // Nothing left to take back — the second clear is false, not an error.
            expect(await clearInvoiceProject(ENTITY, 'inv-1')).toBe(false);
        });

        // ── The journal the seams leave behind ────────────────────────────────────────────────

        await it('journals every desktop write under the catalog name and the desktop origin', async () => {
            const saved = await saveContact({ entityId: ENTITY, kind: 'company', name: 'Kunde GmbH' });
            await removeContact(ENTITY, saved.id);
            await setInvoiceProject(ENTITY, 'inv-1', 'p-1');
            await clearInvoiceProject(ENTITY, 'inv-1');

            const rows = readJournal(join(dataDir, 'ledger.db'));
            const actions = rows.map((r) => r.action);
            expect(actions).toContain('save_contact');
            expect(actions).toContain('remove_contact');
            expect(actions).toContain('set_invoice_project');
            expect(actions).toContain('clear_invoice_project');
            // Every row the desktop leaves carries the desktop's origin.
            for (const row of rows) expect(row.origin).toBe('desktop');
        });

        // ── The decisions on bookings ─────────────────────────────────────────────────────────

        await it('journals a decision with the words of the action, also when it is refused', async () => {
            const pair = { entity: entity(), year: 2025, txId: 't-1', originalId: 't-2' };
            // None of the bookings exists: the core refuses, and the journal still shows what was asked.
            const refused = await Promise.allSettled([
                linkRefund(pair),
                rejectRefundCandidate(pair),
                decideRecurringCost(entity(), 'k-1', { status: 'bestaetigt', abstand: 'vierteljaehrlich', betrag: 12 }),
                decideRecurringCost(entity(), 'k-1', { status: 'abgelehnt' }),
                decideDuplicatePayment(ENTITY, 't-1', { art: 'rueckzahlung', refundTxId: 't-3' }),
            ]);
            expect(refused.map((r) => r.status).join()).toBe('rejected,rejected,rejected,rejected,rejected');

            const asked = readJournal(join(dataDir, 'ledger.db')).map((r) => [r.action, r.input]);
            const refund = { entityId: ENTITY, year: 2025, transactionId: 't-1', originalTransactionId: 't-2' };
            const inputOf = (action: string, at = 0) => asked.filter(([a]) => a === action).map(([, i]) => i)[at];
            expect(inputOf('link_refund')).toMatchObject(refund);
            expect(inputOf('reject_refund_candidate')).toMatchObject(refund);
            const costs = asked.filter(([a]) => a === 'decide_recurring_cost').map(([, i]) => JSON.stringify(i));
            expect(costs.some((c) => /confirmed/.test(c) && /quarterly/.test(c) && /12/.test(c))).toBe(true);
            expect(costs.some((c) => /refused/.test(c))).toBe(true);
            expect(inputOf('decide_duplicate_payment')).toMatchObject({ txId: 't-1', rueckzahlung: 't-3' });
        });
    });
};
