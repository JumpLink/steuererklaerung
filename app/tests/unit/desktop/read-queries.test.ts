/**
 * The reads the window moves into the worker: what `transaktionenQuery` and `steuerQuery` return for a
 * business and a privat entity, and how they degrade. Invented bookings; a fake session, no worker.
 */

import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { UnifiedTransaction } from '@steuererklaerung/store';
import { recordClassificationDecision } from '../../../src/core/actions/classifications.ts';
import { storeReceipt } from '../../../src/core/actions/documents.ts';
import { resolveEntityDms } from '../../../src/core/actions/link-candidates.ts';
import { saveContact } from '../../../src/core/actions/contacts.ts';
import { saveContractRecord } from '../../../src/core/actions/contracts.ts';
import { writeTaxOfficeMessage } from '../../../src/core/actions/tax-office-messages.ts';
import { recordFilingEvent } from '../../../src/core/actions/filing-events.ts';
import { recordFiling } from '../../../src/core/actions/filings.ts';
import { addTimeEntry, startTracking } from '../../../src/core/actions/time.ts';
import { writeManifestFixture } from '../../helpers/manifest-fixture.ts';
import type { Reply } from '../../../src/frontends/desktop/worker/reply.ts';
import { createReadApi } from '../../../src/frontends/desktop/read/api.ts';
import { queries, steuerQuery, transaktionenQuery } from '../../../src/frontends/desktop/read/queries.ts';
import type { PresenterSession } from '../../../src/core/presenters/session.ts';
import type { EntityModel } from '../../../src/core/presenters/workspace.ts';
import { aggregateEuerByTransactions } from '../../../src/core/elster/euer-transactions.ts';
import { saveEntityDms, type ElsterConfig } from '../../../src/core/config/index.ts';
import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import { ERIC_STATUS_READ } from '../../../src/core/presenters/absenden.ts';
import { capabilities } from '../../../src/core/countries/index.ts';

const txs: UnifiedTransaction[] = [
    {
        id: 'q1',
        source: 'camt',
        accountKey: 'camt:test',
        bookingDate: '2026-02-03',
        amount: -119,
        currency: 'EUR',
        counterparty: 'Küstenlicht Bildagentur',
        purpose: 'Bürobedarf Bildlizenz',
    },
    {
        id: 'q2',
        source: 'camt',
        accountKey: 'camt:test',
        bookingDate: '2026-05-06',
        amount: 1190,
        currency: 'EUR',
        counterparty: 'Hafenlicht GmbH',
        purpose: 'Rechnung RE-2026-0001',
    },
];

function makeSession(aggregate: PresenterSession['aggregate']): PresenterSession {
    return {
        elster: () => ({ account_labels: {} }) as unknown as ElsterConfig,
        aggregate,
        documents: async () => ({ docs: [], dmsKind: 'builtin' as const }),
        memo: (_entity: unknown, _year: number, _key: string, build: () => Promise<unknown>) => build(),
        invalidate: () => {},
    } as unknown as PresenterSession;
}

const okSession = makeSession(async () => aggregateEuerByTransactions(txs, new Map(), 2026, { detail: true }));

function makeEntity(over: Partial<EntityModel>): EntityModel {
    return {
        id: 'firma',
        name: 'Beispiel GbR',
        kind: 'gbr',
        country: 'DE',
        taxModule: 'de' as const,
        capabilities: capabilities({}),
        hasElster: true,
        hasEst: false,
        years: [2026],
        defaultYear: 2026,
        accountKeys: [],
        dmsType: 'builtin',
        ...over,
    } as EntityModel;
}

const business = makeEntity({ elster: { account_labels: {} } as unknown as ElsterConfig });
const privat = makeEntity({ id: 'privat', name: 'Privat', kind: 'privat' as never, elster: undefined });

export default async () => {
    await describe('read queries', async () => {
        let dir = '';
        let prev: Record<string, string | undefined> = {};
        const useManifest = (manifest: string | undefined) => {
            if (manifest === undefined) process.env.STEUER_WORKSPACE = join(dir, 'fehlt.json');
            else {
                const file = join(dir, 'steuererklaerung.json');
                writeFileSync(file, manifest);
                process.env.STEUER_WORKSPACE = file;
            }
        };
        beforeEach(async () => {
            prev = { STEUER_WORKSPACE: process.env.STEUER_WORKSPACE, LEDGER_DB_PATH: process.env.LEDGER_DB_PATH };
            dir = mkdtempSync(join(tmpdir(), 'bh-read-queries-'));
            process.env.LEDGER_DB_PATH = join(dir, 'ledger.db');
        });
        afterEach(async () => {
            for (const [k, v] of Object.entries(prev)) {
                if (v === undefined) delete process.env[k];
                else process.env[k] = v;
            }
            rmSync(dir, { recursive: true, force: true });
        });

        await it('transaktionen: a business entity gets the classified rows and its projects', async () => {
            useManifest(
                JSON.stringify({
                    version: 1,
                    entities: [{ id: 'firma', name: 'Beispiel GbR', kind: 'gbr', accounts: [], projects: [] }],
                }),
            );
            const r = await transaktionenQuery(okSession, business, 2026);
            expect(r.data.classified).toBe(true);
            expect(r.data.rows.map((x) => x.id).join()).toBe('q2,q1'); // newest first
            expect(r.projekte === null).toBe(false);
            expect(r.projekteFehler).toBe(undefined);
        });

        await it('transaktionen: an entity without ELSTER gets the raw list and no projects', async () => {
            useManifest(undefined);
            const r = await transaktionenQuery(okSession, privat, 2026);
            expect(r.data.classified).toBe(false);
            expect(r.projekte).toBe(null);
            expect(r.projekteFehler).toBe(undefined);
        });

        await it('transaktionen: a failing project view keeps the bookings and reports why', async () => {
            useManifest(undefined);
            const r = await transaktionenQuery(okSession, business, 2026);
            expect(r.data.rows.length).toBe(2);
            expect(r.projekte).toBe(null);
            expect(r.projektAuswahl.length).toBe(0);
            expect(typeof r.projekteFehler).toBe('string');
        });

        await it('steuer: strips the per-booking detail and resolves the optional reports to null on failure', async () => {
            // No ELSTER config on the entity: the EÜR still works, the annual reports cannot.
            const r = await steuerQuery(okSession, privat, 2026);
            expect(r.euer.aggregate.detail).toBe(undefined);
            expect(r.euer.aggregate.totals.profit).toBe(1190 / 1.19 - 119 / 1.19);
            expect(r.uste).toBe(null);
            expect(r.gewst).toBe(null);
            expect(r.fest).toBe(null);
        });

        await it('steuer: the EÜR is required — its failure rejects', async () => {
            const failing = makeSession(async () => {
                throw new Error('keine Daten');
            });
            let msg = '';
            try {
                await steuerQuery(failing, business, 2026);
            } catch (e) {
                msg = e instanceof Error ? e.message : String(e);
            }
            expect(msg).toBe('keine Daten');
        });
    });

    await describe('the reads of the manifest and the ledger', async () => {
        let dir = '';
        let prev: Record<string, string | undefined> = {};
        const api = createReadApi();
        const read = async <T>(reply: Promise<Reply<T>>): Promise<T> => {
            const answer = await reply;
            if (!answer.ok) throw new Error(answer.error.message);
            // Every answer leaves the thread: what cannot be cloned would fail only in the window.
            return structuredClone(answer.value);
        };

        beforeEach(async () => {
            prev = Object.fromEntries(
                ['STEUER_WORKSPACE', 'LEDGER_DB_PATH', 'TRANSACTIONS_DATA_DIR'].map((k) => [k, process.env[k]]),
            );
            dir = mkdtempSync(join(tmpdir(), 'bh-reads-'));
            const { path } = writeManifestFixture({
                entities: [
                    {
                        id: 'firma',
                        kind: 'gbr',
                        invoicing: { type: 'self', mail_templates: [] },
                        projects: [{ id: 'p-1', name: 'Alpha Site', contactId: 'c-1' }],
                        recurring: [
                            {
                                id: 'kunde-hosting',
                                projectId: 'p-1',
                                customer: { name: 'Hafenlicht GmbH', contactId: 'c-1' },
                                intervalMonths: 12,
                                nextPeriod: { start: '2026-02-01', end: '2027-01-31' },
                                items: [{ title: 'Hosting', quantity: 1, unitPrice: 100, vatRate: 19 }],
                            },
                        ],
                    },
                    { id: 'andere', kind: 'gbr', invoicing: { type: 'qonto' } },
                ],
            });
            process.env.STEUER_WORKSPACE = path;
            process.env.TRANSACTIONS_DATA_DIR = join(dir, 'transactions-data');
            process.env.LEDGER_DB_PATH = join(dir, 'ledger.db');
            saveContact({ id: 'c-1', entityId: 'firma', kind: 'company', name: 'Hafenlicht GmbH', isCustomer: true });
        });
        afterEach(async () => {
            for (const [k, v] of Object.entries(prev)) {
                if (v === undefined) delete process.env[k];
                else process.env[k] = v;
            }
            rmSync(dir, { recursive: true, force: true });
        });

        await it('projects: with their contacts and recurring invoices', async () => {
            const page = await read(api.projects('firma'));
            expect(page.projects.map((p) => p.name)).toStrictEqual(['Alpha Site']);
            expect(page.contacts.map((c) => c.id)).toStrictEqual(['c-1']);
            expect(page.schedulesByProject.get('p-1')).toStrictEqual(['kunde-hosting']);
        });

        await it('scheduleForm: the schedule by its id, and what a new one must not take', async () => {
            const edit = await read(api.scheduleForm('firma', 'kunde-hosting'));
            expect(edit.schedule?.customer.name).toBe('Hafenlicht GmbH');
            const fresh = await read(api.scheduleForm('firma', null));
            expect(fresh.schedule).toBe(null);
            expect(fresh.takenIds).toStrictEqual(['kunde-hosting']);
            // Another entity's schedule is not found under its id.
            expect((await read(api.scheduleForm('andere', 'kunde-hosting'))).schedule).toBe(null);
        });

        await it('time: the running timer, the names and the projects', async () => {
            startTracking({ entityId: 'firma', project: 'Alpha Site', projectId: 'p-1', contactId: 'c-1' });
            const page = await read(api.time('firma'));
            expect(page.running?.projectId).toBe('p-1');
            expect(page.names.get('c-1')).toBe('Hafenlicht GmbH');
            expect((await read(api.time('andere'))).running).toBe(null);
        });

        await it('openProjectTime and projectTimeDraft: only the open time of that project', async () => {
            const [day, contactId, projectId] = ['2026-03-02', 'c-1', 'p-1'];
            const worked = (project: string, link: string | null) =>
                addTimeEntry({
                    entityId: 'firma',
                    project,
                    projectId: link,
                    contactId,
                    startedAt: `${day} 10:00`,
                    endedAt: `${day} 12:00`,
                });
            const mine = worked('Alpha Site', projectId);
            worked('Etwas anderes', null);
            expect((await read(api.openProjectTime('firma', projectId))).map((e) => e.id)).toStrictEqual([mine.id]);
            const draft = await read(
                api.projectTimeDraft(
                    'firma',
                    { id: projectId, name: 'Alpha Site' },
                    { grouping: 'gesamt', hourlyRate: 80, vatRate: 0.19 },
                ),
            );
            expect(draft.net).toBe(160);
            // Without a rate there is no price, and none is made up.
            const none = await api.projectTimeDraft(
                'firma',
                { id: projectId, name: 'Alpha Site' },
                { grouping: 'gesamt', hourlyRate: null, vatRate: 0.19 },
            );
            expect(none.ok).toBe(false);
        });

        await it('linkableDocuments and documentFile: a receipt by its name, and its file', async () => {
            const { provider } = resolveEntityDms('firma');
            const bytes = new TextEncoder().encode('%PDF-1.4 kein echtes PDF');
            const { id } = await storeReceipt(provider, { bytes, filename: 'hafenlicht.pdf', today: '2026-03-01' });
            expect((await read(api.linkableDocuments('firma', 'hafenlicht'))).map((d) => d.id)).toStrictEqual([id]);
            expect((await read(api.linkableDocuments('firma', 'strom'))).length).toBe(0);
            const firma = { id: 'firma', name: 'Firma', dmsType: 'builtin' } as EntityModel;
            expect([...(await read(api.documentFile(firma, id)))!.bytes]).toStrictEqual([...bytes]);
            expect(await read(api.linkCandidates('firma', { documentId: id }))).toStrictEqual([]);
            // Neither side named is a mistake of the caller, not an empty answer.
            expect((await api.linkCandidates('firma', {})).ok).toBe(false);
        });

        await it('bookingDecision: what was decided, and a receipt that cannot be read leaves the rest', async () => {
            const session = {
                ...okSession,
                dms: () => ({ kind: 'builtin', get: () => Promise.reject(new Error('Speicher weg')) }),
            } as unknown as PresenterSession;
            recordClassificationDecision({ transactionId: 'q1', category: '4930 Bürobedarf', note: 'Papier' });
            const [first, untouched] = await Promise.all([
                queries.bookingDecision(session, business, 2026, 'q1', 7),
                queries.bookingDecision(session, business, 2026, 'q2', null),
            ]);
            expect(first.decision?.note).toBe('Papier');
            expect(first.log.length).toBe(1);
            expect(first.receipt).toStrictEqual({ documentId: 7, title: null, correspondent: null, aiNote: null });
            expect(first.categories.length > 0).toBe(true);
            expect(untouched.decision).toBe(null);
            expect(untouched.receipt).toBe(null);
        });

        await it('entityNames, lockedYears and paperlessReady: what the manifest and the ledger say', async () => {
            expect(await read(api.entityNames(['gibt-es-nicht']))).toBe('gibt-es-nicht');
            expect(await read(api.lockedYears('firma'))).toStrictEqual([]);
            expect(await read(api.paperlessReady())).toBe(false);
        });

        await it('contracts: the list, one contract, and null for an unknown id', async () => {
            const { id } = saveContractRecord({ entityId: 'firma', name: 'Strom', amount: 50, cycle: 'monatlich' });
            const list = await read(api.contracts('firma'));
            expect(list.contracts.map((c) => c.name)).toStrictEqual(['Strom']);
            expect(list.monthlyTotal).toBe(50);
            expect((await read(api.contracts('andere'))).contracts.length).toBe(0);
            expect((await read(api.contract(id)))?.detail.contract.name).toBe('Strom');
            expect(await read(api.contract('gibt-es-nicht'))).toBe(null);
            expect((await read(api.contractDeadlinesIcs('firma'))).startsWith('BEGIN:VCALENDAR')).toBe(true);
        });

        await it('invoicesPage and claims: an entity that cannot invoice says why', async () => {
            const own = await read(api.invoicesPage('firma'));
            expect(own.block).toBe(null);
            expect(own.capabilities === null).toBe(false);
            expect(own.recurring.map((e) => e.id)).toStrictEqual(['kunde-hosting']);
            const other = await read(api.invoicesPage('andere'));
            expect(typeof other.block).toBe('string');
            expect(other.capabilities).toBe(null);
            expect((await read(api.claims('andere'))).block).toBe(other.block);
        });

        await it('invoices: the list with its mails, and one of them by its id', async () => {
            const list = await read(api.invoices('firma'));
            expect(list.invoices.length).toBe(0);
            expect(list.mails.size).toBe(0);
            expect(await read(api.invoice('firma', 'gibt-es-nicht'))).toBe(null);
        });

        await it('fristen: every part answers for itself', async () => {
            const est = { entityId: 'firma', kind: 'est', period: '2025' };
            recordFiling({ ...est, filedAt: '2026-02-01', declaredAmount: 120 });
            recordFiling({ entityId: 'firma', kind: 'ustva', period: '2026-Q1' });
            recordFilingEvent({ ...est, type: 'query', date: '2026-03-02', dueDate: '2026-03-20' });
            const page = await read(api.fristen());
            expect(page.letters.ok && page.letters.value.map((e) => e.type)).toStrictEqual(['query']);
            expect(page.payments.ok).toBe(true);
            expect(page.dates.ok).toBe(true);
            // No Paperless is set up here. Its part says so, and the tax dates are there all the same.
            expect(page.openItems.ok).toBe(false);
            // Only a filed return can be what a letter is about.
            const choices = await read(api.filingChoices());
            expect(choices.map((c) => `${c.kind} ${c.period}`)).toStrictEqual(['est 2025']);
        });

        await it('messages to the tax office: the list, one of them, and what they can be about', async () => {
            const est = { entityId: 'firma', kind: 'est', period: '2025' };
            recordFiling({ ...est, filedAt: '2026-02-01' });
            // More time is asked for before a return is filed, so an open one counts as well.
            recordFiling({ entityId: 'firma', kind: 'gewst', period: '2025' });
            const about = (await read(api.messageFilings())).map((f) => `${f.kind} ${f.period}`);
            expect(about.includes('est 2025') && about.includes('gewst 2025')).toBe(true);
            expect(new Set(about).size).toBe(about.length);

            const draft = await writeTaxOfficeMessage({ ...est, type: 'message', subject: 'Frage', text: 'Text' });
            const page = await read(api.fristen());
            expect(page.messages.ok && page.messages.value.map((m) => m.subject)).toStrictEqual(['Frage']);
            const one = await read(api.taxOfficeMessage(draft.id));
            expect([one?.message.id, one?.device, one?.ericAvailable]).toStrictEqual([draft.id, null, false]);
            expect(await read(api.taxOfficeMessage('gibt-es-nicht'))).toBe(null);
        });

        await it('ustva: nothing without a config, and a reason when there is no source', async () => {
            expect(await read(api.ustva(privat, 2026))).toStrictEqual([]);
            const answer = await api.ustva({ ...business, id: 'andere', dmsType: 'none' as never }, 2026);
            expect(!answer.ok && answer.error.name).toBe('DmsUnsupportedError');
            const file = await api.ustvaQuarterXml(privat, 2026, 1, {} as never);
            expect(file.ok).toBe(false);
        });

        await it('accountTargets: who may get an account, and nobody without a workspace', async () => {
            const targets = await read(api.accountTargets('fints:Musterbank:*'));
            expect(targets?.entities.map((e) => e.id)).toStrictEqual(['firma', 'andere']);
            expect(targets?.entities.every((e) => e.refusal === undefined)).toBe(true);
            expect(targets?.owner).toBe(null);
            process.env.STEUER_WORKSPACE = join(dir, 'fehlt.json');
            expect(await read(api.accountTargets())).toBe(null);
        });

        await it('settings: what is stored, and a revision that moves with the file', async () => {
            const page = await read(api.settings('firma'));
            expect(page.entity.ok && page.entity.value.config.revision).toBe(await read(api.manifestRevision()));
            expect(page.entity.ok && page.entity.value.dms.type).toBe('builtin');
            expect(page.mailbox?.ok && page.mailbox.value).toStrictEqual({
                account: null,
                passwordStored: false,
                lastFetch: null,
            });
            saveEntityDms('firma', { type: 'paperless', paperlessUrl: 'https://dms.example', paperlessToken: 'x' });
            expect((await read(api.storedEntityConfig('firma'))).revision).not.toBe(
                page.entity.ok && page.entity.value.config.revision,
            );
            expect(await read(api.paperlessUrl('firma'))).toBe('https://dms.example');
            const paperless = await read(api.settings('firma'));
            expect(paperless.mailbox).toBe(null);
            // The token stays where it is.
            expect(JSON.stringify(paperless).includes('"x"')).toBe(false);
        });

        await it('settings: without a workspace the settings of the person are there', async () => {
            process.env.STEUER_WORKSPACE = join(dir, 'fehlt.json');
            const page = await read(api.settings('firma'));
            expect(page.backup.keep).toBeGreaterThan(0);
            expect(page.general.assistantEnabled).toBe(false);
            expect(!page.entity.ok && page.entity.error.name).toBe('ManifestMissingError');
        });

        await it('ericCard: what the entity stores, and never the number of the build', async () => {
            const card = await read(api.ericCard('firma', 'files'));
            expect(card.configuredHome).toBe(undefined);
            expect(typeof card.herstellerIdBundled).toBe('boolean');
            expect(typeof card.libPath).toBe('string');
            expect((await read(api.ericCard(null, 'files'))).keystorePath).toBe(undefined);
        });

        await it('invoiceForm: the customers and projects to choose from', async () => {
            const form = await read(api.invoiceForm('firma', null));
            expect(form.customers.map((c) => c.id)).toStrictEqual(['c-1']);
            expect(form.projects.map((p) => p.id)).toStrictEqual(['p-1']);
            expect(form.projectId).toBe(null);
        });
    });

    await describe('the ERiC of the main device', async () => {
        await it('is asked for with the read of the catalogue', async () => {
            const { name, schemaVersion, onCopy } = CATALOG[ERIC_STATUS_READ.name]!;
            expect({ name, schemaVersion }).toStrictEqual({ ...ERIC_STATUS_READ });
            expect(onCopy).toBe('live');
        });
    });

    await describe('createReadApi', async () => {
        await it('answers every read of the list, a failure as data', async () => {
            const api = createReadApi() as unknown as Record<string, (...args: unknown[]) => Promise<{ ok: boolean }>>;
            const names = Object.keys(queries);
            expect(names.filter((name) => typeof api[name] !== 'function').join()).toBe('');
            // Without a year or an entity a read fails; it must answer with the error, never throw.
            expect((await api.steuerkonto!(undefined, undefined)).ok).toBe(false);
        });
    });
};
