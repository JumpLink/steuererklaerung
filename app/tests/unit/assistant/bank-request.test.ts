/**
 * The `bank` approval kind (ADR 0008): the FinTS reads, `request_bank_fetch`, and the app-side
 * executor. A temp manifest, a temp ledger, a temp FinTS data directory and a stubbed bank call
 * throughout — nothing here reaches a bank, and nothing touches the person's own data.
 */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { enqueueApproval, getApproval, migrate, openLedger } from '@steuererklaerung/store';

import {
    approvalSignalPath,
    claimApprovalRequest,
    decideApprovalRequest,
    getApprovalRequest,
    APPROVAL_TTL_MS,
    type ApprovalStoreOptions,
    listApprovalRequests,
} from '../../../src/core/actions/assistant/approvals.ts';
import {
    bankSafeMessage,
    executeBankRequest,
    requestBankFetch,
    type BankDetails,
    fetchFromBank,
} from '../../../src/core/actions/assistant/bank-request.ts';
import { finTSInteraction, setFinTSInteraction } from '../../../src/core/clients/fints/interaction.ts';
import { clearCatalogToolTiers } from '../../../src/core/actions/assistant/write-tiers.ts';
import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import { runAction } from '../../../src/core/commands/catalog/run.ts';
import { secretFieldsOf } from '../../../src/core/commands/catalog/risks.ts';
import { resetDeviceIdCache } from '../../../src/core/commands/device.ts';
import { clearActions } from '../../../src/core/commands/registry.ts';
import { demoDir } from '../../../src/core/config/demo.ts';
import { awaitApproval, type ApprovalRouter } from '../../../src/frontends/mcp/approvals.ts';
import { TEST_SANDBOX } from '../../helpers/isolate-env.ts';
import { writeManifestFixture, type FixtureEntity } from '../../helpers/manifest-fixture.ts';

const RUN = { origin: 'desktop' as const };
const ACCOUNT = 'musterbank';
const SECRET_PIN = 's3cretpin99';

/** The environment variables a test here changes; each is put back afterwards. */
const ENV = ['STEUER_WORKSPACE', 'FINTS_DATA_DIR', 'LEDGER_DB_PATH', `FINTS_PIN_${ACCOUNT}`] as const;

export default async () => {
    await describe('the bank approval kind', async () => {
        let dir = '';
        let manifestDir = '';
        let store: ApprovalStoreOptions;
        let clock = 0;
        const saved = new Map<string, string | undefined>();

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'bank-request-'));
            clock = Date.now();
            for (const key of ENV) saved.set(key, process.env[key]);
            process.env.LEDGER_DB_PATH = join(dir, 'ledger.db');
            process.env.FINTS_DATA_DIR = join(dir, 'fints-data');
            delete process.env[`FINTS_PIN_${ACCOUNT}`];
            store = { dbPath: join(dir, 'ledger.db'), signalPath: join(dir, 'signal'), now: () => new Date(clock) };
            resetDeviceIdCache();
            clearActions();
            clearCatalogToolTiers();

            const demo = JSON.parse(readFileSync(join(demoDir(), 'steuererklaerung.json'), 'utf8')) as {
                entities: FixtureEntity[];
                [k: string]: unknown;
            };
            const made = writeManifestFixture({
                ...demo,
                entities: demo.entities.map((e) => ({ ...e, accounts: e.accounts ?? [] })),
                fints: {
                    accounts: [
                        {
                            name: ACCOUNT,
                            url: 'https://fints.example.invalid',
                            blz: '12345678',
                            user_id: 'demo-user',
                            product_id: 'demo-product',
                        },
                    ],
                },
            });
            manifestDir = made.dir;
            process.env.STEUER_WORKSPACE = made.path;
        });

        afterEach(() => {
            for (const key of ENV) {
                const before = saved.get(key);
                if (before === undefined) delete process.env[key];
                else process.env[key] = before;
            }
            rmSync(dir, { recursive: true, force: true });
            if (manifestDir) rmSync(manifestDir, { recursive: true, force: true });
            manifestDir = '';
            clearActions();
            clearCatalogToolTiers();
        });

        /** What the last sync would have stored, plus a secret-looking field that must not come out. */
        function persistBankingData(): void {
            mkdirSync(process.env.FINTS_DATA_DIR as string, { recursive: true });
            writeFileSync(
                join(process.env.FINTS_DATA_DIR as string, `${ACCOUNT}.json`),
                JSON.stringify({
                    bpd: {
                        bankName: 'Musterbank',
                        availableTanMethodIds: ['942'],
                        supportedTanMethods: [
                            { id: '942', name: 'pushTAN' },
                            { id: '900', name: 'unused' },
                        ],
                    },
                    upd: {
                        bankAccounts: [{ accountNumber: '4711', iban: 'DE00123456780000004711', pin: SECRET_PIN }],
                    },
                }),
            );
        }

        function queued(extra: Record<string, unknown> = {}) {
            return requestBankFetch(
                { operation: 'balance', account: ACCOUNT, accountNumber: '4711', ...extra },
                'ses_t',
                { store },
            );
        }

        const details = (): BankDetails => ({
            operation: 'balance',
            account: ACCOUNT,
            accountNumber: '4711',
            from: null,
            to: null,
        });

        // ── The two reads ─────────────────────────────────────────────────────────────────────────

        await it('reads the accounts and the TAN methods of the last sync, without a secret', async () => {
            persistBankingData();
            const accounts = (await runAction('list_fints_accounts', {}, RUN)) as {
                synced: boolean;
                items: Record<string, unknown>[];
            };
            expect(accounts.synced).toBe(true);
            expect(accounts.items).toStrictEqual([{ accountNumber: '4711', iban: 'DE00123456780000004711' }]);
            const methods = (await runAction('list_fints_tan_methods', {}, RUN)) as {
                synced: boolean;
                items: unknown[];
            };
            expect(methods.items).toStrictEqual([{ id: '942', name: 'pushTAN' }]);
            expect(JSON.stringify([accounts, methods]).includes(SECRET_PIN)).toBe(false);
        });

        await it('says to sync first when nothing is persisted', async () => {
            const accounts = (await runAction('list_fints_accounts', {}, RUN)) as {
                synced: boolean;
                items: unknown[];
                message: string;
            };
            expect(accounts.synced).toBe(false);
            expect(accounts.items).toStrictEqual([]);
            expect(accounts.message.includes('sync')).toBe(true);
            const methods = (await runAction('list_fints_tan_methods', {}, RUN)) as { synced: boolean };
            expect(methods.synced).toBe(false);
        });

        // ── The request ───────────────────────────────────────────────────────────────────────────

        await it('queues a request through the action, wakes the desktop and contacts nobody', async () => {
            const out = (await runAction(
                'request_bank_fetch',
                { operation: 'transactions', accountNumber: '4711', from: '2026-01-01', to: '2026-01-31' },
                RUN,
            )) as { status: string; id: string };
            expect(out.status).toBe('approval_pending');
            const record = getApprovalRequest(out.id, store);
            expect(record?.kind).toBe('bank');
            expect(record?.status).toBe('pending');
            expect(record?.details).toStrictEqual({
                operation: 'transactions',
                account: ACCOUNT,
                accountNumber: '4711',
                from: '2026-01-01',
                to: '2026-01-31',
            });
            // The signal lands in the test sandbox, never under the person's own data directory.
            expect(approvalSignalPath().startsWith(TEST_SANDBOX)).toBe(true);
            expect(existsSync(approvalSignalPath())).toBe(true);
        });

        await it('refuses a request that cannot be run', async () => {
            await expect(runAction('request_bank_fetch', { operation: 'balance' }, RUN)).rejects.toThrow(
                /accountNumber/,
            );
            await expect(
                runAction(
                    'request_bank_fetch',
                    { operation: 'transactions', accountNumber: '1', from: 'gestern' },
                    RUN,
                ),
            ).rejects.toThrow(/YYYY-MM-DD/);
            await expect(runAction('request_bank_fetch', { operation: 'sync', account: 'nope' }, RUN)).rejects.toThrow(
                /nope/,
            );
        });

        await it('has no secret-like field in any input schema or answer', async () => {
            for (const name of ['list_fints_accounts', 'list_fints_tan_methods', 'request_bank_fetch']) {
                expect(CATALOG[name]).toBeTruthy();
                expect(secretFieldsOf(name)).toStrictEqual([]);
            }
            const out = await runAction('request_bank_fetch', { operation: 'sync' }, RUN);
            expect(JSON.stringify(out)).toStrictEqual(
                JSON.stringify({
                    status: 'approval_pending',
                    id: (out as { id: string }).id,
                    message: `The person has to run this in the app. Call assistant_await_approval with id ${(out as { id: string }).id}.`,
                }),
            );
        });

        await it('makes the call at once on the command line, and journals no bank data', async () => {
            const asked: BankDetails[] = [];
            const answer = await fetchFromBank(
                { operation: 'transactions', accountNumber: '4711', from: '2026-01-01' },
                {
                    run: async (d) => {
                        asked.push(d);
                        return [{ purpose: 'Miete', pin: SECRET_PIN }];
                    },
                },
            );
            expect(asked[0].account).toBe(ACCOUNT);
            expect(JSON.stringify(answer)).toContain('Miete');
            expect(JSON.stringify(answer)).not.toContain(SECRET_PIN);
            const kept = JSON.stringify(CATALOG.request_bank_fetch.journalAnswer?.(answer));
            expect(kept).toContain('4711');
            expect(kept).not.toContain('Miete');

            // Nothing is queued, and without a terminal the bank's question is refused.
            const cli = { ...RUN, origin: 'cli' as const };
            await expect(runAction('request_bank_fetch', { operation: 'sync' }, cli)).rejects.toThrow();
            expect(listApprovalRequests('pending', store).length).toBe(0);
        });

        // ── No bare approve, from anywhere ────────────────────────────────────────────────────────

        await it('refuses a bare approve in the core and the MCP wait', async () => {
            const id = queued().id;
            expect(() => decideApprovalRequest(id, 'approved', store)).toThrow(/running it/);

            // The MCP wait only reports: it never claims or runs a bank request.
            let invoked = 0;
            const router: ApprovalRouter = {
                has: () => false,
                invoke: async () => {
                    invoked++;
                    return {};
                },
                store,
            };
            const waited = (await awaitApproval(id, 0, router, { sleep: async () => undefined, now: () => clock })) as {
                content: { text: string }[];
            };
            expect((JSON.parse(waited.content[0].text) as { status: string }).status).toBe('pending');
            expect(invoked).toBe(0);
            expect(getApprovalRequest(id, store)?.status).toBe('pending');
        });

        await it('lets the person reject, and expires an undecided request after 24 hours', async () => {
            const rejected = queued().id;
            expect(decideApprovalRequest(rejected, 'rejected', store)).toBe(true);
            expect(getApprovalRequest(rejected, store)?.status).toBe('rejected');

            const open = queued().id;
            expect(getApprovalRequest(open, store)?.status).toBe('pending');
            clock += APPROVAL_TTL_MS + 1000;
            expect(getApprovalRequest(open, store)?.status).toBe('expired');
        });

        // ── The executor the desktop calls ────────────────────────────────────────────────────────

        await it('claims, runs the stubbed call and completes as executed with a secret-free result', async () => {
            const id = queued().id;
            const calls: BankDetails[] = [];
            const outcome = await executeBankRequest(id, {
                store,
                run: async (d) => {
                    calls.push(d);
                    return { balance: 12.5, currency: 'EUR', pin: SECRET_PIN };
                },
            });
            expect(outcome.ok).toBe(true);
            expect(calls).toStrictEqual([details()]);
            const record = getApprovalRequest(id, store);
            expect(record?.status).toBe('executed');
            const result = record?.result as { balance: Record<string, unknown>; stored: string };
            expect(result.balance).toStrictEqual({ balance: 12.5, currency: 'EUR' });
            expect(JSON.stringify(record).includes(SECRET_PIN)).toBe(false);

            // The agent reads the outcome with the await tool.
            const router: ApprovalRouter = { has: () => false, invoke: async () => ({}), store };
            const waited = (await awaitApproval(id, 0, router)) as { content: { text: string }[] };
            const body = JSON.parse(waited.content[0].text) as { status: string; result: { operation: string } };
            expect(body.status).toBe('executed');
            expect(body.result.operation).toBe('balance');
        });

        await it('shapes the result of a transactions fetch and a sync like the CLI prints them', async () => {
            const t = requestBankFetch({ operation: 'transactions', accountNumber: '4711' }, 'ses_t', { store });
            await executeBankRequest(t.id, { store, run: async () => [{ amount: 1 }, { amount: 2 }] });
            const tr = getApprovalRequest(t.id, store)?.result as { count: number; statements: unknown[] };
            expect(tr.count).toBe(2);
            expect(tr.statements).toStrictEqual([{ amount: 1 }, { amount: 2 }]);

            const s = requestBankFetch({ operation: 'sync' }, 'ses_t', { store });
            await executeBankRequest(s.id, {
                store,
                run: async () => ({ bankName: 'Musterbank', accounts: [], tanMethods: [], messages: [] }),
            });
            const sr = getApprovalRequest(s.id, store)?.result as { bankName: string; stored: string };
            expect(sr.bankName).toBe('Musterbank');
            expect(sr.stored.includes('saved locally')).toBe(true);
        });

        await it('fails a cancelled TAN dialog without the PIN or a protocol dump', async () => {
            process.env[`FINTS_PIN_${ACCOUNT}`] = SECRET_PIN;
            const id = queued().id;
            const previous = finTSInteraction();
            setFinTSInteraction({
                requestTan: () => Promise.reject(new Error('Cancelled — the bank received no answer.')),
                requestPin: () => Promise.reject(new Error('unused')),
                notify: () => undefined,
            });
            try {
                const outcome = await executeBankRequest(id, {
                    store,
                    run: async () => {
                        await finTSInteraction().requestTan({ accountName: ACCOUNT });
                        return {};
                    },
                });
                expect(outcome).toStrictEqual({ ok: false, message: 'Cancelled — the bank received no answer.' });
            } finally {
                setFinTSInteraction(previous);
            }
            expect(getApprovalRequest(id, store)?.status).toBe('failed');
        });

        await it('fails a bank error with a one-line message that hides the PIN', async () => {
            process.env[`FINTS_PIN_${ACCOUNT}`] = SECRET_PIN;
            const id = queued().id;
            const outcome = await executeBankRequest(id, {
                store,
                run: async () => {
                    throw new Error(`bank refused ${SECRET_PIN} (pin=1234)\nHNHBK:1:3+0000000099+300'HNSHK:2:4+PIN`);
                },
            });
            expect(outcome.ok).toBe(false);
            const record = JSON.stringify(getApprovalRequest(id, store));
            for (const leaked of [SECRET_PIN, '1234', 'HNHBK']) expect(record.includes(leaked)).toBe(false);
            expect(bankSafeMessage(new Error('x'.repeat(1000))).length).toBeLessThan(300);
        });

        await it('cannot execute a request twice', async () => {
            const id = queued().id;
            let runs = 0;
            const run = async () => {
                runs++;
                return {};
            };
            expect((await executeBankRequest(id, { store, run })).ok).toBe(true);
            const again = await executeBankRequest(id, { store, run });
            expect(again.ok).toBe(false);
            expect(runs).toBe(1);

            // A claim somebody else already holds: the executor loses and runs nothing.
            const other = queued().id;
            expect(claimApprovalRequest(other, 'pending', store)).toBe(true);
            expect((await executeBankRequest(other, { store, run })).ok).toBe(false);
            expect(claimApprovalRequest(other, 'pending', store)).toBe(false);
            expect(runs).toBe(1);
        });

        await it('executes only a bank request', async () => {
            const db = openLedger(store.dbPath as string);
            try {
                migrate(db);
                enqueueApproval(
                    db,
                    {
                        id: 'apr_generic',
                        session: 's',
                        kind: 'generic',
                        tool: 'lock_period',
                        args: {},
                        summary: 'Run.',
                    },
                    new Date(clock).toISOString(),
                );
            } finally {
                db.close();
            }
            const outcome = await executeBankRequest('apr_generic', { store, run: async () => ({}) });
            expect(outcome.ok).toBe(false);
            expect(getApprovalRequest('apr_generic', store)?.status).toBe('pending');
        });

        // ── The store ─────────────────────────────────────────────────────────────────────────────

        await it('accepts the bank kind in a ledger that already holds other requests', async () => {
            const path = join(dir, 'old-ledger.db');
            const at = new Date(clock).toISOString();
            const db = openLedger(path);
            try {
                migrate(db);
                enqueueApproval(
                    db,
                    {
                        id: 'apr_old1',
                        session: 's',
                        kind: 'generic',
                        tool: 'lock_period',
                        args: {},
                        summary: 'Run.',
                    },
                    at,
                );
                enqueueApproval(
                    db,
                    {
                        id: 'apr_old2',
                        session: 's',
                        kind: 'submission',
                        tool: 'request_submission',
                        args: {},
                        summary: 'Send.',
                    },
                    at,
                );
                // Opening it again — what every app start does — must keep the rows.
                migrate(db);
                enqueueApproval(
                    db,
                    {
                        id: 'apr_new',
                        session: 's',
                        kind: 'bank',
                        tool: 'request_bank_fetch',
                        args: {},
                        summary: 'Ask.',
                    },
                    at,
                );
                expect(getApproval(db, 'apr_new')?.kind).toBe('bank');
                expect(getApproval(db, 'apr_old1')?.kind).toBe('generic');
                expect(getApproval(db, 'apr_old2')?.kind).toBe('submission');
            } finally {
                db.close();
            }
        });
    });
};
