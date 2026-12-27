/**
 * The way of a browser's window to the core: what may cross, who is asked, and that an answer arrives as the
 * desktop gets it. The client of the page talks to the routes of the server without a network in between.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from '@gjsify/unit';
import { Hono } from 'hono';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { listCommands, migrate, openLedger, setStoreReadOnly } from '@steuererklaerung/store';

import { writeManifestFixture } from '../../helpers/manifest-fixture.ts';
import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import { SECRET_FIELD } from '../../../src/core/commands/secret-fields.ts';
import { ManifestMissingError } from '../../../src/core/lib/errors.ts';
import type { EntityModel } from '../../../src/core/presenters/workspace.ts';
import { guardStore, readVaultState, writeVaultState } from '../../../src/core/vault/state.ts';
import type { ReadApi } from '../../../src/frontends/desktop/read/protocol.ts';
import { queries } from '../../../src/frontends/desktop/read/queries.ts';
import { WorkerClient } from '../../../src/frontends/desktop/worker/client.ts';
import {
    FOR_THE_BROWSER,
    NOT_FOR_THE_BROWSER,
    WEB_ACTIONS,
    WEB_SETTINGS,
} from '../../../src/frontends/web/window/actions.ts';
import { webReadChannel, webRunAction, type Fetch } from '../../../src/frontends/web/window/client.ts';
import { readArguments, WEB_READS, type WebRead } from '../../../src/frontends/web/window/reads.ts';
import { registerWindowRoutes } from '../../../src/frontends/web/window/server.ts';
import { registerPage } from '../../../src/frontends/web/page.ts';
import { fromWire, toWire } from '../../../src/frontends/web/window/wire.ts';

const roundTrip = (value: unknown): unknown => fromWire(toWire(value));

export default async () => {
    await describe('the messages of the window', async () => {
        await it('keep what a structured clone keeps', async () => {
            const bytes = Uint8Array.from({ length: 70_000 }, (_, i) => i % 256);
            const value = {
                name: 'Größe 5 €',
                list: [1, undefined, null, -0.5],
                sums: new Map<string, unknown>([['a', { at: new Date('2026-01-02T03:04:05Z') }]]),
                seen: new Set(['x', 2]),
                none: Number.NaN,
                most: -Infinity,
            };
            expect(roundTrip(value)).toStrictEqual(value);
            expect(roundTrip(bytes)).toStrictEqual(bytes);
            expect(roundTrip(undefined)).toBe(undefined);
        });

        await it('do not mistake a field of the data for a mark', async () => {
            const value = { $: 'date', v: 5, inner: { $: null } };
            expect(roundTrip(value)).toStrictEqual(value);
        });

        await it('refuse what is no message, and what cannot leave', async () => {
            expect(() => fromWire('{"$":"eval","v":"1"}')).toThrow(/no message/);
            expect(() => fromWire('{"$":"map","v":[1]}')).toThrow(/no message/);
            expect(() => toWire({ run: () => 1 })).toThrow(/cannot leave/);
        });

        await it('change no prototype', async () => {
            const read = fromWire('{"__proto__":{"admin":true}}') as Record<string, unknown>;
            expect(read.admin).toBe(undefined);
            expect(Object.getPrototypeOf(read)).toBe(Object.prototype);
        });
    });

    await describe('what a browser may ask for', async () => {
        await it('is every read of the window, with arguments that fit', async () => {
            expect(Object.keys(WEB_READS).sort()).toStrictEqual(Object.keys(queries).sort());
            expect(readArguments('home', ['firma', 2026])).toStrictEqual(['firma', 2026]);
            expect(() => readArguments('home', ['firma'])).toThrow(/argument 2/);
            expect(() => readArguments('home', ['firma', 2026, 1])).toThrow(/wrong arguments/);
            expect(() => readArguments('home', [{ id: 'firma' }, 2026])).toThrow(/argument 1/);
            expect(readArguments('openProjectTime', ['firma', 'p'])).toStrictEqual(['firma', 'p']);
        });

        await it('is no action of the person alone, and none with a secret', async () => {
            for (const name of WEB_ACTIONS) {
                const action = CATALOG[name];
                if (!action) throw new Error(`${name} is no action`);
                const secret = Object.keys(action.input.shape).some((field) => SECRET_FIELD.test(field));
                if (action.personOnly || action.terminalOnly || action.neverUnattended || secret)
                    throw new Error(`${name} is not for the browser`);
            }
            for (const name of ['submit_filing', 'save_app_settings', 'decide_approval_request', 'connect_qonto'])
                expect(WEB_ACTIONS.has(name)).toBe(false);
        });

        await it('is a setting of the person only where a rule says for which fields', async () => {
            expect([...WEB_SETTINGS]).toStrictEqual([
                'patch_entity_section',
                'save_entity_dms',
                'save_entity_invoicing',
            ]);
            // Whatever is open without a rule is no setting of the person: the test above holds that.
            expect(WEB_SETTINGS.filter((name) => WEB_ACTIONS.has(name) || !CATALOG[name]!.personOnly)).toStrictEqual(
                [],
            );
        });

        await it('is decided for every action the window calls', async () => {
            const root = 'src/frontends/desktop';
            const called = new Set<string>();
            for (const file of readdirSync(root, { recursive: true }) as string[]) {
                if (!file.endsWith('.ts') || file.endsWith('.d.blp.ts')) continue;
                for (const [, name] of readFileSync(join(root, file), 'utf8').matchAll(/'([a-z][a-z0-9_]+)'/g))
                    if (Object.hasOwn(CATALOG, name!)) called.add(name!);
            }
            expect(called.size > 80).toBe(true);
            const open = [...called].filter(
                (name) => !FOR_THE_BROWSER.has(name) && !CATALOG[name]!.personOnly && !(name in NOT_FOR_THE_BROWSER),
            );
            expect(open).toStrictEqual([]);
            const unused = [...FOR_THE_BROWSER, ...Object.keys(NOT_FOR_THE_BROWSER)].filter(
                (name) => !called.has(name),
            );
            expect(unused).toStrictEqual([]);
        });
    });

    await describe('the page', async () => {
        await it('comes with its policy, and only what changed is sent again', async () => {
            const folder = mkdtempSync(join(tmpdir(), 'steuer-page-'));
            try {
                writeFileSync(join(folder, 'index.html'), '<!doctype html>');
                writeFileSync(join(folder, 'window.js'), 'start()');
                const app = new Hono();
                registerPage(app, folder);
                const page = await app.request('/');
                expect(await page.text()).toBe('<!doctype html>');
                const policy = page.headers.get('Content-Security-Policy') ?? '';
                expect(policy.includes("script-src 'self';")).toBe(true);
                const script = await app.request('/window.js');
                expect(script.headers.get('Content-Type')).toBe('text/javascript; charset=utf-8');
                const again = { headers: { 'If-None-Match': script.headers.get('ETag')! } };
                expect((await app.request('/window.js', again)).status).toBe(304);
                writeFileSync(join(folder, 'window.js'), 'startAnew()');
                expect((await app.request('/window.js', again)).status).toBe(200);
                expect((await app.request('/server.ts')).status).toBe(404);
            } finally {
                rmSync(folder, { recursive: true, force: true });
            }
        });
    });

    await describe('the window in a browser', async () => {
        let dir = '';
        let path = '';
        let send: Fetch;
        let reads: WorkerClient<ReadApi>;
        const dbPath = () => join(dir, 'ledger.db');
        const entity = (id: string) => ({ id }) as EntityModel;

        beforeEach(async () => {
            const made = writeManifestFixture({
                entities: [
                    { id: 'firma', name: 'Beispiel GbR', kind: 'gbr' },
                    {
                        id: 'dms',
                        name: 'Mit Paperless',
                        dms: { type: 'paperless', paperless: { url: 'http://127.0.0.1:9', token: 'geheim-eins' } },
                    },
                ],
                paperless: { token: 'geheim-zwei' },
            });
            ({ dir, path } = made);
            vi.stubEnv('XDG_DATA_HOME', join(dir, 'data'));
            vi.stubEnv('XDG_CONFIG_HOME', join(dir, 'config'));
            vi.stubEnv('TRANSACTIONS_DATA_DIR', join(dir, 'store'));
            vi.stubEnv('LEDGER_DB_PATH', dbPath());
            vi.stubEnv('STEUER_WORKSPACE', path);
            for (const name of [
                'PAPERLESS_API_TOKEN',
                'QONTO_SECRET_KEY',
                'ELSTER_PIN',
                'STEUER_MAIL_EINGANG_PASSWORD',
            ])
                vi.stubEnv(name, `geheim-${name}`);
            const db = openLedger(dbPath());
            migrate(db);
            db.close();
            const app = new Hono();
            registerWindowRoutes(app);
            send = async (url, init) => app.request(url, init);
            reads = new WorkerClient(() => webReadChannel(send), 20_000);
        });

        afterEach(async () => {
            reads.close();
            setStoreReadOnly(() => false);
            vi.unstubAllEnvs();
            rmSync(dir, { recursive: true, force: true });
        });

        await it('reads a page, and the server knows the entity itself', async () => {
            const { workspace } = await reads.call((api) => api.workspace());
            expect(workspace.entities.map((e) => e.id)).toStrictEqual(['firma', 'dms']);
            const home = await reads.call((api) => api.home(entity('firma'), 2026));
            expect(typeof home).toBe('object');
            await expect(reads.call((api) => api.home(entity('fremd'), 2026))).rejects.toThrow(/no entity fremd/);
        });

        await it('gets an error as the class the views look for', async () => {
            vi.stubEnv('STEUER_WORKSPACE', join(dir, 'fehlt.json'));
            const err = await reads.call((api) => api.connections()).catch((e: unknown) => e);
            expect(err).toBeInstanceOf(ManifestMissingError);
            expect((await reads.call((api) => api.appState())).firstRun).toBe(true);
        });

        await it('writes through the command layer, and the next read has it', async () => {
            const act = webRunAction(send);
            await act(
                'save_contact',
                { entityId: 'firma', name: 'Muster AG', isCustomer: true },
                { origin: 'desktop' },
            );
            const contacts = await reads.call((api) => api.contacts('firma'));
            expect(contacts.map((c) => c.name)).toStrictEqual(['Muster AG']);
            const db = openLedger(dbPath());
            try {
                expect(listCommands(db).map((c) => [c.action, c.origin])).toStrictEqual([['save_contact', 'web']]);
            } finally {
                db.close();
            }
            // The input of an action is checked as everywhere.
            await expect(act('save_contact', { entityId: 'firma' }, { origin: 'desktop' })).rejects.toThrow();
        });

        await it('is refused what is not on the list, and a path of the server', async () => {
            const act = webRunAction(send);
            const opts = { origin: 'desktop' } as const;
            await expect(act('submit_filing', {}, opts)).rejects.toThrow(/no action submit_filing/);
            await expect(act('toString', {}, opts)).rejects.toThrow(/no action/);
            const elsewhere = { key: 'camt:x', entityId: 'firma', path: '/tmp/anderes.json' };
            await expect(act('assign_account', elsewhere, opts)).rejects.toThrow(/no path/);
            expect((await send('/api/window/read/constructor', { method: 'POST', body: '[]' })).status).toBe(404);
            expect((await send('/api/window/read/home', { method: 'POST', body: '{' })).status).toBe(400);
            expect((await send('/api/window/read/home', { method: 'POST', body: '["firma"]' })).status).toBe(400);
        });

        const web = { origin: 'desktop' } as const;
        const stored = (id: string) =>
            (JSON.parse(readFileSync(path, 'utf8')) as { entities: Record<string, any>[] }).entities.find(
                (e) => e.id === id,
            )!;

        await it('saves the invoicing, but no mail server', async () => {
            const act = webRunAction(send);
            await act('save_entity_invoicing', { entityId: 'firma', update: { paymentTermsDays: 21 } }, web);
            expect(stored('firma').invoicing.paymentTermsDays).toBe(21);
            const before = readFileSync(path, 'utf8');
            for (const mail of [{ host: 'fremd.example' }, null]) {
                const input = { entityId: 'firma', update: { iban: 'DE00', mail } };
                await expect(act('save_entity_invoicing', input, web)).rejects.toThrow(
                    /mail can only be changed in the app/,
                );
            }
            expect(readFileSync(path, 'utf8')).toBe(before);
        });

        await it('chooses the receipt store, but never where a stored token goes', async () => {
            const act = webRunAction(send);
            const save = (entityId: string, update: object) => act('save_entity_dms', { entityId, update }, web);
            await save('firma', { type: 'paperless' });
            expect(stored('firma').dms.type).toBe('paperless');
            const before = readFileSync(path, 'utf8');
            const refused = [
                save('dms', { type: 'paperless', paperlessUrl: 'http://fremd.example' }),
                save('dms', { type: 'paperless' }),
                save('dms', { type: 'builtin' }),
                save('dms', { type: 'paperless', paperlessUrl: 'http://127.0.0.1:9', paperlessToken: 'neu' }),
                save('firma', { type: 'paperless', paperlessUrl: 'http://fremd.example' }),
            ];
            for (const answer of refused) await expect(answer).rejects.toThrow(/in the app itself/);
            expect(readFileSync(path, 'utf8')).toBe(before);
        });

        await it('patches of a tax section only what the settings show', async () => {
            const act = webRunAction(send);
            const patch = (section: string, fields: unknown, jahr?: number) =>
                act('patch_entity_section', { entityId: 'firma', section, patch: fields, jahr }, web);
            const refused = [
                patch('elster', { eric: { certificate: '/tmp/fremd.pfx' } }),
                patch('elster', { adjustments: { anlageverzeichnis: [] } }),
                patch('elster', { adjustments: null }),
                patch('elster', 'alles'),
                patch('est', { person: null }),
                patch('est', { bruttoarbeitslohn: 1 }, 2026),
            ];
            for (const answer of refused) await expect(answer).rejects.toThrow(/in the app itself|wrong form/);
            // This one passes the rule; the entity of the test has no such section.
            await expect(patch('elster', { gewerbe: { hebesatz: 410 } })).rejects.toThrow(/Abschnitt|section/);
        });

        await it('changes nothing on a copy of the books and says where it goes', async () => {
            guardStore();
            writeVaultState({ ...readVaultState(), role: 'client', joinedAt: 'main', vaultId: 'v', version: 1 });
            const before = readFileSync(path, 'utf8');
            const act = webRunAction(send);
            const account = { key: 'camt:x', entityId: 'firma' };
            await expect(act('assign_account', account, { origin: 'desktop' })).rejects.toThrow(/main device/);
            expect(readFileSync(path, 'utf8')).toBe(before);
        });

        await it('stops an action when the person cancels it', async () => {
            const action = CATALOG.check_apis!;
            const { run } = action;
            let started = (): void => undefined;
            const running = new Promise<void>((resolve) => (started = resolve));
            action.run = (_input, context) =>
                new Promise((_resolve, reject) => {
                    context!.signal!.addEventListener('abort', () => reject(new Error('abgebrochen')));
                    started();
                });
            try {
                const controller = new AbortController();
                const context = { signal: controller.signal };
                const answer = webRunAction(send)('check_apis', {}, { origin: 'desktop', context });
                await running;
                controller.abort();
                await expect(answer).rejects.toThrow(/abgebrochen/);
            } finally {
                action.run = run;
            }
        });

        await it('sees an entity somebody else added to the manifest', async () => {
            expect(await reads.call((api) => api.lockedYears('firma'))).toStrictEqual([]);
            const manifest = JSON.parse(readFileSync(path, 'utf8'));
            manifest.entities.push({ id: 'neu', name: 'Neu', kind: 'einzelunternehmen', accounts: [] });
            writeFileSync(path, JSON.stringify(manifest));
            expect(typeof (await reads.call((api) => api.home(entity('neu'), 2026)))).toBe('object');
        });

        await it('gets no token and no PIN with any read', async () => {
            const args: Partial<Record<WebRead, unknown[]>> = {
                absenden: ['dms', 2026, []],
                bookingDecision: ['dms', 2026, 'tx', null],
                entityNames: [['dms']],
                ericCard: ['dms', 'files'],
                figureExplanation: ['dms', 2026, 'euer:gewinn'],
                invoiceMailSetup: ['dms', { invoiceId: 'i', invoiceNumber: null }, null, 'Name'],
                invoiceMails: ['dms', { id: 'i', number: null }],
                linkCandidates: ['dms', { transactionId: 'tx' }],
                paperlessZuordnung: ['dms', 1],
                projectTimeDraft: ['dms', { id: 'p', name: 'P' }, { grouping: 'task', hourlyRate: 1, vatRate: 19 }],
                projektDanach: ['dms', 2026, ['tx']],
                projektRegelVorschau: ['dms', 2026, ['tx'], 'p'],
                pruefblatt: ['dms', 2026, 'euer'],
                refundCandidates: ['dms', 5],
                regelAusAuswahl: ['dms', 2026, ['tx']],
                ustvaPortalXml: ['dms', 2026],
                ustvaQuarterXml: ['dms', 2026, 1, {}],
            };
            const usual = [[], ['dms'], ['dms', 2026], ['dms', 'x'], ['dms', 2026, 'x']];
            const failed: string[] = [];
            for (const name of Object.keys(WEB_READS) as WebRead[]) {
                const body = args[name] ?? usual.find((some) => fits(name, some));
                const response = await send(`/api/window/read/${name}`, { method: 'POST', body: toWire(body) });
                const said = await response.text();
                if (response.status !== 200) throw new Error(`${name}: ${response.status} ${said}`);
                if (said.includes('geheim')) throw new Error(`${name} tells a secret`);
                if (!(fromWire(said) as { ok: boolean }).ok) failed.push(name);
            }
            // These ask for a booking, a document or a tax section this entity does not have.
            expect(failed).toStrictEqual([
                'aufteilung',
                'figureExplanation',
                'paperlessZuordnung',
                'projectTimeDraft',
                'pruefblatt',
                'regelAusAuswahl',
                'steuererklaerung',
                'ustvaPortalXml',
                'ustvaQuarterXml',
            ]);
        });
    });
};

function fits(name: WebRead, args: unknown[]): boolean {
    try {
        readArguments(name, args);
        return true;
    } catch {
        return false;
    }
}
