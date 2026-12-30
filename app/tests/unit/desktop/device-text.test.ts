/** What the window says about the devices. No catalogue answers in the test run: the English msgids. */
import { describe, expect, it } from '@gjsify/unit';

import type { DeviceView } from '../../../src/core/devices/index.ts';
import type { PendingChange, SyncStatus } from '../../../src/core/vault/index.ts';
import {
    canDiscard,
    changeText,
    changeTitle,
    deviceBanner,
    deviceText,
    folderText,
    roleText,
} from '../../../src/frontends/desktop/device-text.ts';

const when = (iso: string): string => `<${iso}>`;

const COPY: SyncStatus = {
    role: 'client',
    changesBooks: false,
    mainDevice: { id: 'm', name: 'Tower' },
    version: 3,
    syncedAt: 'T',
    supersededBy: null,
    pendingChanges: 0,
    folder: null,
    refusedChanges: 0,
    progress: { writtenAt: 0, source: { id: 'm', name: 'Tower' }, offered: 3, receiving: null, error: null },
};
const MAIN: SyncStatus = { ...COPY, role: 'main', changesBooks: true, progress: null };
const DEVICE: DeviceView = {
    id: 'm',
    name: 'Tower',
    connected: true,
    revoked: false,
    pairedAt: 'P',
    lastSeen: 'S',
    appVersion: '1.0.0',
    addresses: [],
};
const change = (over: Partial<PendingChange>): PendingChange => ({
    id: '1',
    action: 'save_contact',
    input: { name: 'Erika Muster' },
    createdAt: null,
    state: 'queued',
    answer: null,
    ...over,
});

export default async () => {
    await describe('the devices in words', async () => {
        await it('says what this device is and how current its copy is', async () => {
            expect(roleText(MAIN, when).title).toBe('Main device');
            expect(roleText(COPY, when).subtitle).toBe('Copy from <T>');
            expect(roleText({ ...COPY, progress: null }, when).subtitle).toBe(
                'Copy from <T> · No connection to the main device',
            );
            expect(roleText({ ...COPY, syncedAt: null }, when).subtitle.startsWith('Waiting for the first copy')).toBe(
                true,
            );
        });

        await it('puts a failed transfer before everything else about the copy, in the words of the window', async () => {
            const error = { code: 'newer-app', message: 'raw', at: 'T' };
            const text = roleText({ ...COPY, progress: { ...COPY.progress!, error } }, when).subtitle;
            expect(text.includes('newer version of the app')).toBe(true);
            const unknown = { ...error, code: 'transfer-failed' };
            expect(roleText({ ...COPY, progress: { ...COPY.progress!, error: unknown } }, when).subtitle).toBe(
                'The last transfer failed: raw',
            );
        });

        await it('puts the choice between two main devices first', async () => {
            const both: SyncStatus = { ...MAIN, supersededBy: { id: 'x', name: 'Laptop' }, refusedChanges: 2 };
            expect(deviceBanner(both)).toBe('Laptop is the main device now');
            expect(deviceBanner({ ...COPY, refusedChanges: 2 })).toBe('2 changes were not taken by the main device');
            expect(deviceBanner(COPY)).toBe(null);
        });

        await it('says which folder is shared and whether it is there', async () => {
            const folder = { path: '/cloud', found: true, leftAt: null };
            expect(folderText(null, when).startsWith('None.')).toBe(true);
            expect(folderText(folder, when)).toBe('/cloud');
            expect(folderText({ ...folder, leftAt: 'T' }, when)).toBe('/cloud · written <T>');
            expect(folderText({ ...folder, found: false }, when)).toBe('/cloud is not there right now');
        });

        await it('describes a device', async () => {
            expect(deviceText(DEVICE, COPY, when)).toBe('Main device · Connected · Version 1.0.0');
            const away = { ...DEVICE, id: 'n', connected: false, appVersion: null };
            expect(deviceText(away, COPY, when)).toBe('Last connected <S>');
            expect(deviceText({ ...away, lastSeen: null }, COPY, when)).toBe('Not connected yet');
            expect(deviceText({ ...DEVICE, revoked: true }, COPY, when)).toBe('Revoked, no longer let in');
        });

        await it('names a change by what it is about and says why it was not taken', async () => {
            expect(changeTitle(change({}))).toBe('Contact: Erika Muster');
            expect(changeTitle(change({ input: { firstName: 'Erika', lastName: 'Muster' } }))).toBe(
                'Contact: Erika Muster',
            );
            expect(changeTitle(change({ action: 'save_contract', input: null }))).toBe('save_contract');
            expect(changeText(change({ state: 'rejected', answer: 'Nope.' }))).toBe('Not taken: Nope.');
            expect(changeText(change({ state: 'rejected', answer: { some: 'data' } }))).toBe(
                'Not taken by the main device.',
            );
            expect(canDiscard(change({ state: 'sent' }))).toBe(false);
            expect(canDiscard(change({ state: 'conflict' }))).toBe(true);
        });
    });
};
