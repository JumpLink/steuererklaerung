/** What the web UI changes goes through the command layer: journalled, and refused on a copy of the books. */
import { afterEach, beforeEach, describe, expect, it, vi } from '@gjsify/unit';
import { Hono } from 'hono';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { listCommands, migrate, openLedger, setStoreReadOnly } from '@steuererklaerung/store';

import { writeManifestFixture } from '../../helpers/manifest-fixture.ts';
import { listEntityContacts } from '../../../src/core/actions/contacts.ts';
import { setAssistantOfferedOverride } from '../../../src/core/config/assistant-offered.ts';
import { loadAppSettings } from '../../../src/core/config/index.ts';
import { loadUserSettings } from '../../../src/core/config/user-settings.ts';
import { guardStore, readVaultState, writeVaultState } from '../../../src/core/vault/state.ts';
import { registerAccountRoutes } from '../../../src/frontends/web/account-routes.ts';
import { registerContactsRoutes } from '../../../src/frontends/web/contacts-routes.ts';
import { registerRecurringRoutes } from '../../../src/frontends/web/recurring-routes.ts';
import { registerApiRoutes, type MetaInfo } from '../../../src/frontends/web/routes.ts';

const meta = {
    entities: [{ id: 'gbr', name: 'Muster GbR', years: [2025], defaultYear: 2025, hasEst: false }],
    defaultEntity: 'gbr',
    paperlessUrl: null,
} as unknown as MetaInfo;

export default async () => {
    await describe('what the web UI changes', async () => {
        let dir = '';
        let manifest = '';
        let app = new Hono();
        const dbPath = () => join(dir, 'ledger.db');
        const post = (path: string, body: unknown = {}) =>
            app.request(path, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(body),
            });
        const journal = () => {
            const db = openLedger(dbPath());
            try {
                return listCommands(db).map((c) => ({ action: c.action, origin: c.origin, status: c.status }));
            } finally {
                db.close();
            }
        };

        beforeEach(async () => {
            dir = mkdtempSync(join(tmpdir(), 'steuer-web-'));
            vi.stubEnv('XDG_DATA_HOME', join(dir, 'data'));
            vi.stubEnv('XDG_CONFIG_HOME', join(dir, 'config'));
            vi.stubEnv('TRANSACTIONS_DATA_DIR', join(dir, 'store'));
            vi.stubEnv('LEDGER_DB_PATH', dbPath());
            const made = writeManifestFixture({
                entities: [{ id: 'gbr', name: 'Muster GbR', kind: 'gbr' }],
                app: { assistant: { enabled: true, autonomy: 'read-only' } },
            });
            manifest = made.path;
            vi.stubEnv('STEUER_WORKSPACE', manifest);
            const db = openLedger(dbPath());
            migrate(db);
            db.close();
            app = new Hono();
            registerApiRoutes(app, new Map(), meta);
            registerContactsRoutes(app, { meta });
            registerRecurringRoutes(app, { meta });
            registerAccountRoutes(app, { entities: [], rebuildCache: async () => {} });
        });
        afterEach(async () => {
            setStoreReadOnly(() => false);
            vi.unstubAllEnvs();
            rmSync(dir, { recursive: true, force: true });
        });

        await it('leaves a journal row for a contact, saved and removed', async () => {
            const saved = await post('/api/contacts?entity=gbr', { name: 'Muster AG', isCustomer: true });
            expect(saved.status).toBe(200);
            const { contact } = (await saved.json()) as { contact: { id: string; name: string } };
            expect(contact.name).toBe('Muster AG');
            expect((await post(`/api/contacts/${contact.id}/delete?entity=gbr`)).status).toBe(200);
            expect(listEntityContacts('gbr')).toHaveLength(0);
            expect(journal()).toStrictEqual([
                { action: 'save_contact', origin: 'web', status: 'accepted' },
                { action: 'remove_contact', origin: 'web', status: 'accepted' },
            ]);
        });

        await it('saves the settings and keeps the autonomy another window set', async () => {
            const page = (await (await app.request('/api/settings')).json()) as Record<string, unknown>;
            const res = await post('/api/settings', {
                ...page,
                assistant: { enabled: false, autonomy: 'full' },
                lernmodus: true,
            });
            expect(res.status).toBe(200);
            const now = loadAppSettings();
            expect(now.lernmodus).toBe(true);
            expect(now.assistant.autonomy).toBe('read-only');
            expect(journal().map((c) => c.action)).toStrictEqual(['save_app_settings']);
            // Saved again without a change, there is nothing to write.
            await post('/api/settings', { ...page, lernmodus: true });
            expect(journal()).toHaveLength(1);
        });

        await it('saves the consent to the assistant for the person, where the build offers it', async () => {
            const page = (await (await app.request('/api/settings')).json()) as Record<string, unknown>;
            const yes = { ...page, assistant: { enabled: true, autonomy: 'read-only' } };
            try {
                setAssistantOfferedOverride(false);
                await post('/api/settings', yes);
                expect(journal()).toHaveLength(0);
                setAssistantOfferedOverride(true);
                await post('/api/settings', yes);
                expect(journal().map((c) => c.action)).toStrictEqual(['patch_user_settings']);
                expect(loadUserSettings().aiAssistant).toBe(true);
            } finally {
                setAssistantOfferedOverride(null);
            }
        });

        await it('saves the invoicing of an entity', async () => {
            const res = await post('/api/entity-invoicing?entity=gbr', { type: 'self', paymentTermsDays: 21 });
            expect(res.status).toBe(200);
            const saved = JSON.parse(readFileSync(manifest, 'utf-8')) as {
                entities: { invoicing: Record<string, unknown> }[];
            };
            expect(saved.entities[0].invoicing.paymentTermsDays).toBe(21);
            expect(journal()).toStrictEqual([{ action: 'save_entity_invoicing', origin: 'web', status: 'accepted' }]);
        });

        await it('imports a bank file and answers with the reason when it cannot be read', async () => {
            const res = await post('/api/accounts/import', {
                format: 'paypal',
                filename: 'x.csv',
                contentBase64: Buffer.from('no,csv').toString('base64'),
            });
            const body = (await res.json()) as { error?: string };
            expect(journal().map((c) => c.action)).toStrictEqual(['import_account_file']);
            expect(res.status === 200 || !!body.error).toBe(true);
        });

        await it('changes nothing on a copy of the books and says where it goes', async () => {
            guardStore();
            writeVaultState({ ...readVaultState(), role: 'client', joinedAt: 'main', vaultId: 'v', version: 1 });
            const before = readFileSync(manifest, 'utf-8');
            const res = await post('/api/accounts/remove', { accountKey: 'camt:x', mode: 'delete-all' });
            expect(res.status).toBe(500);
            expect(((await res.json()) as { error: string }).error).toContain('Hauptgerät');
            const invoicing = await post('/api/entity-invoicing?entity=gbr', { type: 'self' });
            expect(((await invoicing.json()) as { error: string }).error).toContain('Hauptgerät');
            expect(readFileSync(manifest, 'utf-8')).toBe(before);
        });
    });
};
