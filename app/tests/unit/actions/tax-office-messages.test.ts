/** From the draft of a message to the tax office to what a sent one changes here. ERiC is a fake. */
import { afterEach, beforeEach, describe, expect, it, vi } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { EricSendResult } from '@steuererklaerung/eric';
import { documentUse, ledgerDbPath, openLedger } from '@steuererklaerung/store';

import { acknowledgePrivacy } from '../../../src/core/actions/elster/privacy-ack.ts';
import type { EricStatus } from '../../../src/core/actions/elster/eric-status.ts';
import { listFilingEvents, recordFilingEvent } from '../../../src/core/actions/filing-events.ts';
import { listFilingDocuments, recordFiling } from '../../../src/core/actions/filings.ts';
import { resolveEntityDms } from '../../../src/core/actions/link-candidates.ts';
import {
    checkTaxOfficeMessage,
    listTaxOfficeMessages,
    messageEricDeps,
    removeTaxOfficeMessage,
    sendTaxOfficeMessage,
    settleTaxOfficeMessage,
    writeTaxOfficeMessage,
} from '../../../src/core/actions/tax-office-messages.ts';
import { taxOfficeSender } from '../../../src/core/actions/tax-office-sender.ts';
import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import { type FixtureEntity, writeManifestFixture } from '../../helpers/manifest-fixture.ts';

const EST = { entityId: 'privat', kind: 'est', period: '2025' } as const;
const PIN = '123456';
const TICKET = 'eh18036z6wkeow6h785tf2taqgfgt8pz';

const person = (id: string, name: string): FixtureEntity => ({
    id,
    kind: 'privat',
    est: {
        entity_id: id,
        veranlagung: 'einzel',
        hersteller_id: '12345',
        person: {
            name,
            steuer_id: '11111111111',
            steuernummer: '18/815/08152',
            geburtsdatum: '1980-02-03',
            strasse: 'Musterweg 12a',
            plz: '27472',
            ort: 'Musterstadt',
        },
    },
});
const business = (id: string, over: Record<string, unknown> = {}): FixtureEntity => ({
    id,
    elster: {
        tax_number: '18/815/08153',
        period: { year: 2026, quarter: 1 },
        hersteller_id: '12345',
        keystore_path: '/certificates/firm.pfx',
        betrieb: { name: 'Muster & Söhne', strasse: 'Hafen 3', plz: '27472', ort: 'Musterstadt', art: 'Design' },
        ...over,
    },
});
const partner = (id: string) => ({ id, name: `${id} Muster`, steuer_id: '11111111111', quote: 0.5 });

export default async () => {
    await describe('messages to the tax office', async () => {
        let dir = '';
        let manifestDir = '';
        const previous = { ...messageEricDeps };
        const sent: { xml: string; form: string; pin: string; allowLive?: boolean; keystore: string }[] = [];
        let answer: Partial<EricSendResult> | Error = {};
        let refusal = '';

        const workspace = (...entities: FixtureEntity[]) => {
            if (manifestDir) rmSync(manifestDir, { recursive: true, force: true });
            const written = writeManifestFixture({ entities });
            manifestDir = written.dir;
            vi.stubEnv('STEUER_WORKSPACE', written.path);
        };

        beforeEach(async () => {
            dir = mkdtempSync(join(tmpdir(), 'steuer-messages-'));
            vi.stubEnv('TRANSACTIONS_DATA_DIR', dir);
            vi.stubEnv('LEDGER_DB_PATH', join(dir, 'ledger.db'));
            vi.stubEnv('XDG_DATA_HOME', dir);
            workspace(person('privat', 'Erika Musterfrau'), business('firma'));
            acknowledgePrivacy();
            sent.length = 0;
            answer = {};
            refusal = '';
            messageEricDeps.status = async () =>
                ({ available: true, plugins: ['checkElsterNachricht', 'checkEinspruch'] }) as unknown as EricStatus;
            messageEricDeps.load = async () => ({
                validateXml: () => ({
                    valid: !refusal,
                    returnCode: refusal ? 610001002 : 0,
                    hinweise: '',
                    fehler: refusal,
                    rawXml: '',
                }),
                sendXml: (xml, form, opts) => {
                    sent.push({ xml, form, pin: opts.pin, allowLive: opts.allowLive, keystore: opts.keystorePath });
                    if (answer instanceof Error) throw answer;
                    return {
                        ok: true,
                        returnCode: 0,
                        testMode: true,
                        transferticket: TICKET,
                        serverantwortXml: '<Antwort/>',
                        rueckgabeXml: '',
                        hinweise: '',
                        fehler: '',
                        ...answer,
                    };
                },
            });
        });
        afterEach(async () => {
            Object.assign(messageEricDeps, previous);
            vi.unstubAllEnvs();
            rmSync(dir, { recursive: true, force: true });
            rmSync(manifestDir, { recursive: true, force: true });
            manifestDir = '';
        });

        const storePdf = async (name = 'Rechnung.pdf', text = 'one') => {
            const { provider } = resolveEntityDms('privat');
            return (await provider.store!({ bytes: new TextEncoder().encode(`%PDF-1.7 ${text}`), filename: name })).id;
        };
        const text = { type: 'message' as const, subject: 'Arbeitszimmer', text: 'Eine Frage dazu.' };
        const keystorePath = '/certificates/privat.pfx';
        const live = (m: { id: string; fingerprint: string }) =>
            sendTaxOfficeMessage({
                id: m.id,
                mode: 'live',
                pin: PIN,
                keystorePath,
                allowLive: true,
                fingerprint: m.fingerprint,
            });

        await it('keeps an unfinished draft and says what is missing', async () => {
            const draft = await writeTaxOfficeMessage({ ...EST, type: 'message', text: 'Eine Frage.' });
            expect([draft.status, draft.filing]).toStrictEqual(['draft', 'Einkommensteuererklärung 2025']);
            expect(draft.problems).toStrictEqual(['The subject is missing.']);
            const refused = await sendTaxOfficeMessage({ id: draft.id, mode: 'test', pin: PIN, keystorePath });
            expect([refused.ok, refused.message, sent.length]).toStrictEqual([false, 'The subject is missing.', 0]);

            const done = await writeTaxOfficeMessage({ ...EST, ...text, id: draft.id });
            expect([done.id, done.problems]).toStrictEqual([draft.id, []]);
            expect(listTaxOfficeMessages().length).toBe(1);
        });

        await it('takes the PDFs from the archive, and only PDFs', async () => {
            const ref = await storePdf('Rechnung – Büro.pdf');
            // Also named with its archive, the ledger keeps the one form it is looked up by.
            const files = [{ documentRef: `builtin:${ref}` }];
            const draft = await writeTaxOfficeMessage({ ...EST, type: 'documents', files });
            expect(draft.files[0].documentRef).toBe(ref);
            expect([draft.files.length, draft.files[0].size, draft.problems]).toStrictEqual([1, 12, []]);
            expect(draft.files[0].name).toMatch(/\.pdf$/);
            expect(draft.notes[draft.notes.length - 1]).toContain('Bitte verwahren Sie daher weiterhin das Original.');
            // The archive does not lose a document a message still needs.
            expect(documentUse(openLedger(ledgerDbPath()), 'builtin', ref, 'privat')).toBe('filing');

            const { provider } = resolveEntityDms('privat');
            const photo = await provider.store!({
                bytes: new Uint8Array([0xff, 0xd8, 0xff]),
                filename: 'foto.jpg',
                mimeType: 'image/jpeg',
            });
            await expect(
                writeTaxOfficeMessage({ ...EST, type: 'documents', files: [{ documentRef: photo.id }] }),
            ).rejects.toThrow(/not a PDF/);
            await expect(
                writeTaxOfficeMessage({ ...EST, type: 'documents', files: [{ documentRef: 'nope' }] }),
            ).rejects.toThrow(/was not found/);
        });

        await it('checks with ERiC and sends nothing', async () => {
            const { id } = await writeTaxOfficeMessage({ ...EST, ...text });
            expect((await checkTaxOfficeMessage(id)).message).toBe('ELSTER would take this message.');
            refusal = 'Das Feld ist falsch.';
            const refused = await checkTaxOfficeMessage(id);
            expect([refused.ok, refused.message]).toStrictEqual([
                false,
                'ERiC validation failed: Das Feld ist falsch.',
            ]);
            messageEricDeps.status = async () =>
                ({ available: true, plugins: ['checkESt_2025'] }) as unknown as EricStatus;
            expect((await checkTaxOfficeMessage(id)).message).toContain('no plugin for messages');
            expect(sent.length).toBe(0);
        });

        await it('sends a test that changes nothing', async () => {
            const { id } = await writeTaxOfficeMessage({ ...EST, ...text });
            const result = await sendTaxOfficeMessage({ id, mode: 'test', pin: PIN, keystorePath });
            expect([result.ok, result.view.status, result.view.transferTicket]).toStrictEqual([true, 'draft', null]);
            expect([sent[0].form, sent[0].pin, sent[0].allowLive, sent[0].keystore]).toStrictEqual([
                'SonstigeNachrichten_22',
                PIN,
                false,
                keystorePath,
            ]);
            expect(sent[0].xml).toContain('<Testmerker>');
        });

        await it('sends live, attaches the files to the return and closes the letter', async () => {
            recordFiling({ ...EST, filedAt: '2026-02-01' });
            const letter = recordFilingEvent({ ...EST, type: 'query', date: '2026-03-02', dueDate: '2026-03-20' });
            const ref = await storePdf();
            const draft = await writeTaxOfficeMessage({
                ...EST,
                type: 'documents',
                eventId: letter.id,
                files: [{ documentRef: ref, name: 'Rechnung.pdf' }],
            });
            const result = await live(draft);
            expect([result.ok, result.transferTicket, result.view.status]).toStrictEqual([true, TICKET, 'sent']);
            expect(sent[0].xml).not.toContain('Testmerker');
            expect(sent[0].allowLive).toBe(true);
            expect(listFilingDocuments().map((d) => [d.documentRef, d.role])).toStrictEqual([[ref, 'sonstiges']]);
            expect(listFilingEvents({ open: true }).length).toBe(0);

            // It is the proof now: neither changed, nor sent again, nor removed.
            expect((await live(draft)).message).toBe('This message was sent already.');
            await expect(writeTaxOfficeMessage({ ...EST, ...text, id: draft.id })).rejects.toThrow(/cannot be changed/);
            expect(() => removeTaxOfficeMessage(draft.id)).toThrow('is kept');
            expect(sent.length).toBe(1);
        });

        await it('sends live only what the person has read', async () => {
            const draft = await writeTaxOfficeMessage({ ...EST, ...text });
            const send = { id: draft.id, mode: 'live' as const, pin: PIN, keystorePath };
            const why = async (over: object) => (await sendTaxOfficeMessage({ ...send, ...over })).message;
            expect(await why({ fingerprint: draft.fingerprint })).toContain('explicit confirmation');
            expect(await why({ allowLive: true })).toContain('has changed since you read it');
            await writeTaxOfficeMessage({ ...EST, ...text, id: draft.id, text: 'Etwas anderes.' });
            expect(await why({ allowLive: true, fingerprint: draft.fingerprint })).toContain('has changed');
            expect(sent.length).toBe(0);
        });

        await it('does not send a document that changed after it was attached', async () => {
            const ref = await storePdf();
            const draft = await writeTaxOfficeMessage({ ...EST, type: 'documents', files: [{ documentRef: ref }] });
            const db = openLedger(ledgerDbPath());
            db.prepare('UPDATE tax_office_message_files SET sha256 = ?').run('0'.repeat(64));
            const changed = listTaxOfficeMessages()[0];
            expect(changed.fingerprint === draft.fingerprint).toBe(false);
            expect((await live(changed)).message).toContain('has changed since it was attached');
            expect(sent.length).toBe(0);
        });

        await it('never sends again by itself when nobody knows whether it arrived', async () => {
            const draft = await writeTaxOfficeMessage({ ...EST, ...text });
            answer = { ok: false, returnCode: 610101200, fehler: 'Zeitüberschreitung' };
            const broken = await live(draft);
            expect([broken.ok, broken.view.status]).toStrictEqual([false, 'submitting']);
            expect((await live(draft)).message).toContain('did not finish');
            expect(sent.length).toBe(1);

            const again = settleTaxOfficeMessage({ id: draft.id, arrived: false });
            expect(again.view.status).toBe('draft');
            answer = new Error('gone');
            expect((await live(draft)).view.status).toBe('submitting');
            const arrived = settleTaxOfficeMessage({ id: draft.id, arrived: true, transferTicket: TICKET });
            expect([arrived.view.status, arrived.view.transferTicket]).toStrictEqual(['sent', TICKET]);
            expect(() => settleTaxOfficeMessage({ id: draft.id, arrived: true })).toThrow('Nothing is open');
        });

        await it('stays a draft when ERiC refuses it before the transfer', async () => {
            const draft = await writeTaxOfficeMessage({ ...EST, ...text });
            answer = { ok: false, returnCode: 610201208, fehler: 'Falsche PIN' };
            const wrongPin = await live(draft);
            expect([wrongPin.view.status, wrongPin.message]).toStrictEqual([
                'draft',
                'ERiC refused the submission (code 610201208): Falsche PIN',
            ]);
        });

        await it('objects to the notice it names and warns about the period', async () => {
            recordFiling({ ...EST, filedAt: '2025-12-01' });
            const notice = recordFilingEvent({ ...EST, type: 'notice', date: '2025-12-29', dueDate: '2099-01-30' });
            const objection = { ...EST, ...text, type: 'objection' as const, eventId: notice.id };
            const draft = await writeTaxOfficeMessage({
                ...objection,
                details: { suspension: 'full', extendTo: '2099-01-01' },
            });
            // The date comes from the notice, and what belongs to another kind of message is left out.
            expect(draft.details).toStrictEqual({ noticeDate: '2025-12-29', suspension: 'full' });
            expect(draft.notes[0]).toContain('has to arrive by 30.01.2099');
            expect(draft.notes[1]).toContain('§ 237 AO');

            const late = await writeTaxOfficeMessage({
                ...EST,
                ...text,
                type: 'objection',
                details: { noticeDate: '2025-06-02' },
            });
            expect(late.notes[0]).toContain('ended on 07.07.2025');
            expect((await live(draft)).ok).toBe(true);
            expect(listFilingEvents({ open: true }).length).toBe(0);
        });

        await it('knows who writes', async () => {
            const own = taxOfficeSender('firma');
            expect([own.sender.person, own.sender.lastName, own.sender.taxNumber, own.keystorePath]).toStrictEqual([
                'natural',
                'Musterfrau',
                '18/815/08153',
                '/certificates/firm.pfx',
            ]);
            expect([own.sender.street, own.sender.houseNumber]).toStrictEqual(['Musterweg', '12a']);

            workspace(business('gbr', { gesellschafter: [partner('A'), partner('B')] }));
            const { sender } = taxOfficeSender('gbr');
            expect([sender.person, sender.lastName, sender.street, sender.houseNumber, sender.idNumber]).toStrictEqual([
                'other',
                'Muster & Söhne',
                'Hafen',
                '3',
                undefined,
            ]);

            // Two people and one business: whose it is, is not guessed.
            workspace(person('a', 'Erika Musterfrau'), person('b', 'Max Mustermann'), business('firma'));
            expect(() => taxOfficeSender('firma')).toThrow('not clear who');
        });

        await it('lets an agent write a draft and leaves the sending to the person', async () => {
            for (const name of ['write_tax_office_message', 'check_tax_office_message', 'remove_tax_office_message']) {
                expect([name, CATALOG[name].personOnly === true]).toStrictEqual([name, false]);
            }
            for (const name of ['send_tax_office_message', 'settle_tax_office_message']) {
                expect([name, CATALOG[name].personOnly === true]).toStrictEqual([name, true]);
            }
        });
    });
};
