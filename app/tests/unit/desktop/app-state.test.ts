/**
 * What the window is told before it shows anything: the state of the installation, the workspace, and the
 * form of the setup assistant. Invented manifests in a temp dir; the settings of the person are the sandbox's.
 */

import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { loadManifest } from '../../../src/core/config/index.ts';
import { patchUserSettings, userSettingsPath, loadUserSettings } from '../../../src/core/config/user-settings.ts';
import { vaultStatePath } from '../../../src/core/vault/state.ts';
import { afterTheLast } from '../../../src/frontends/desktop/data/after-the-last.ts';
import { userSettingsStore } from '../../../src/frontends/desktop/last-section.ts';
import { createReadApi } from '../../../src/frontends/desktop/read/api.ts';
import type { Reply } from '../../../src/frontends/desktop/worker/reply.ts';
import { writeManifestFixture } from '../../helpers/manifest-fixture.ts';

async function read<T>(reply: Promise<Reply<T>>): Promise<T> {
    const r = await reply;
    if (!r.ok) throw new Error(r.error.message);
    return r.value;
}

export default async () => {
    await describe('the state of the app', async () => {
        const api = createReadApi();
        let dir = '';
        let path = '';
        let before: string | undefined;

        beforeEach(() => {
            ({ dir, path } = writeManifestFixture({
                entities: [
                    {
                        id: 'firma',
                        name: 'Beispiel GbR',
                        kind: 'gbr',
                        accounts: ['camt:*'],
                        dms: { type: 'paperless', paperless: { url: 'https://dms.example', token: 'geheim' } },
                    },
                    { id: 'privat', name: 'Privat', kind: 'privat' },
                ],
                app: { lernmodus: true },
            }));
            before = process.env.STEUER_WORKSPACE;
            process.env.STEUER_WORKSPACE = path;
            rmSync(userSettingsPath(), { force: true });
        });

        afterEach(() => {
            if (before === undefined) delete process.env.STEUER_WORKSPACE;
            else process.env.STEUER_WORKSPACE = before;
            rmSync(userSettingsPath(), { force: true });
            rmSync(dir, { recursive: true, force: true });
        });

        await it('a set-up installation gets no welcome', async () => {
            const state = await read(api.appState());
            expect(state.firstRun).toBe(false);
            expect(state.welcome).toStrictEqual({ due: false, completed: false, deferred: false });
            expect(state.assistant).toStrictEqual({ enabled: false, answer: false, jobs: false });
            expect(state.lernmodus).toBe(true);
            expect(state.changesBooks).toBe(true);
            expect(state.device.ok && state.device.value.role).toBe('main');
            expect(state.ownManifestPath).toBe(path);
            expect(state.revision).toBe(await read(api.manifestRevision()));
            // Never asked for since the welcome was not put off.
            expect(state.setup.banner).toBe(false);
        });

        await it('a new person gets the welcome, and after "Later" the banner', async () => {
            process.env.STEUER_WORKSPACE = join(dir, 'fehlt.json');
            const fresh = await read(api.appState());
            expect([fresh.firstRun, fresh.welcome.due, fresh.revision]).toStrictEqual([true, true, null]);

            patchUserSettings({ welcomeDeferred: true });
            const later = await read(api.appState());
            expect([later.welcome.due, later.welcome.deferred]).toStrictEqual([false, true]);
            expect(later.setup).toStrictEqual({ gaps: [{ kind: 'no-entity' }], banner: true });

            process.env.STEUER_WORKSPACE = path;
            expect((await read(api.appState())).setup.gaps).toStrictEqual([
                { kind: 'no-account', entityId: 'privat', entityName: 'Privat' },
            ]);
        });

        await it('without a manifest every page that needs none still answers', async () => {
            process.env.STEUER_WORKSPACE = join(dir, 'fehlt.json');
            // As at the first start: no session was made before.
            const first = createReadApi();
            expect((await read(first.appState())).firstRun).toBe(true);
            expect((await read(first.entitySetupForm())).mode).toBe('first-run');
            const settings = await read(first.settings('default'));
            expect(!settings.entity.ok && settings.entity.error.name).toBe('ManifestMissingError');
            const connections = await first.connections();
            expect(!connections.ok && connections.error.name).toBe('ManifestMissingError');
        });

        await it('a manifest that cannot be read leaves the state, and the workspace says why', async () => {
            writeFileSync(path, '{ kaputt');
            const state = await read(api.appState());
            expect([state.firstRun, state.lernmodus]).toStrictEqual([false, false]);
            expect((await api.workspace()).ok).toBe(false);
        });

        await it('an unreadable role changes no books and is reported', async () => {
            const role = vaultStatePath();
            mkdirSync(dirname(role), { recursive: true });
            writeFileSync(role, '{ kaputt');
            try {
                const state = await read(api.appState());
                expect(state.changesBooks).toBe(false);
                expect(!state.device.ok && state.device.error.detail?.code).toBe('vault-state-unreadable');
            } finally {
                rmSync(role, { force: true });
            }
        });

        await it('the devices page has this device, and says so when its role cannot be read', async () => {
            const { overview, status, changes } = await read(api.devices());
            expect([overview.devices.length, status.role, changes.length]).toStrictEqual([0, 'main', 0]);

            const role = vaultStatePath();
            mkdirSync(dirname(role), { recursive: true });
            writeFileSync(role, '{ kaputt');
            try {
                const page = await api.devices();
                expect(!page.ok && page.error.detail?.code).toBe('vault-state-unreadable');
            } finally {
                rmSync(role, { force: true });
            }
        });

        await it('an invoice mail starts from the entity, also without an account to send from', async () => {
            const ref = { invoiceId: 'inv-1', invoiceNumber: 'RE-1' };
            const setup = await read(api.invoiceMailSetup('firma', ref, 'kundin@example.org', 'Beispiel GbR'));
            expect([setup.account, setup.recipient, setup.issuerName]).toStrictEqual([
                null,
                'kundin@example.org',
                'Beispiel GbR',
            ]);
        });

        await it('the workspace carries the revision it was read from', async () => {
            const { revision, workspace } = await read(api.workspace());
            expect(revision).toBe(await read(api.manifestRevision()));
            expect(workspace.entities.map((e) => e.id)).toStrictEqual(['firma', 'privat']);
        });

        await it('the setup starts from what the other entities have, without their token', async () => {
            const form = await read(api.entitySetupForm());
            expect(form.mode).toBe('new-entity');
            expect(form.paperless).toStrictEqual({ entityId: 'firma', url: 'https://dms.example' });
            expect(JSON.stringify(form).includes('geheim')).toBe(false);
            expect(loadManifest(path).entities[0]?.dms?.paperless?.token).toBe('geheim');

            process.env.STEUER_WORKSPACE = join(dir, 'fehlt.json');
            const first = await read(api.entitySetupForm());
            expect([first.mode, first.paperless]).toStrictEqual(['first-run', null]);
        });

        await it('the last page of one entity is stored beside that of the others', async () => {
            patchUserSettings({ lastSections: { firma: 'konten' } });
            const store = userSettingsStore((await read(api.appState())).lastSections);
            store.setLastSection('privat', 'steuer');
            expect([store.getLastSection('firma'), store.getLastSection('privat')]).toStrictEqual(['konten', 'steuer']);
            for (let i = 0; i < 100 && !loadUserSettings().lastSections?.privat; i++) {
                await new Promise((resolve) => setTimeout(resolve, 10));
            }
            expect(loadUserSettings().lastSections).toStrictEqual({ firma: 'konten', privat: 'steuer' });
        });
    });

    await describe('afterTheLast', async () => {
        await it('answers everybody who asks during a read with the one after it', async () => {
            const started: Array<(value: number) => void> = [];
            const ask = afterTheLast(() => new Promise<number>((resolve) => started.push(resolve)));
            const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
            const first = ask();
            await settle();
            const [second, third] = [ask(), ask()];
            await settle();
            expect(started.length).toBe(1);
            started[0]!(1);
            expect(await first).toBe(1);
            await settle();
            expect(started.length).toBe(2);
            started[1]!(2);
            expect([await second, await third]).toStrictEqual([2, 2]);
        });

        await it('reads again after a failure', async () => {
            let calls = 0;
            const ask = afterTheLast(async () => {
                if (++calls === 1) throw new Error('weg');
                return calls;
            });
            await expect(ask()).rejects.toThrow(/weg/);
            expect(await ask()).toBe(2);
        });
    });
};
