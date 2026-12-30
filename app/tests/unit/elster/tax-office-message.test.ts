/**
 * What a message to the tax office needs, and the XML it becomes. The structure was checked against the
 * schemas of ERiC 44.3.6.0, which may not be in the repo (docs/agents/eric.md); these tests keep it.
 */
import { describe, expect, it } from '@gjsify/unit';

import { ericText, ericTexts } from '../../../src/core/elster/eric-texts.ts';
import { mehrzeilig, untransmittable } from '../../../src/core/elster/freitext.ts';
import {
    attachmentName,
    fileProblem,
    type MessageContent,
    messageDatenartVersion,
    messagePlugin,
    messageProblems,
    type MessageSender,
    zeitraumCode,
} from '../../../src/core/elster/tax-office-message.ts';
import { buildMessageEds } from '../../../src/core/elster/tax-office-message-xml.ts';

const TODAY = '2026-05-04';
const PERSON: MessageSender = {
    person: 'natural',
    taxNumber: '18/815/08152',
    idNumber: '11111111111',
    firstName: 'Erika',
    lastName: 'Musterfrau',
    birthDate: '1980-02-03',
    street: 'Musterweg',
    houseNumber: '12a',
    zip: '27472',
    city: 'Musterstadt',
    phone: '04721 / 12 34 (5)',
};
const FIRM: MessageSender = {
    person: 'other',
    taxNumber: '18/815/08152',
    lastName: 'Muster & Söhne GbR',
    street: 'Weg',
    houseNumber: '1',
    zip: '27472',
    city: 'Musterstadt',
};

const message = (over: Partial<MessageContent> = {}): MessageContent => ({
    kind: 'est',
    period: '2025',
    type: 'message',
    subject: 'Arbeitszimmer',
    text: 'Erste Zeile\nZweite Zeile',
    details: {},
    files: [],
    ...over,
});
const file = (name: string, size = 10) => ({ documentRef: 'paperless:1', name, sha256: '', size });
const pdf = (rest = '') => new TextEncoder().encode(`%PDF-1.7${rest}`);
const build = (m: MessageContent, sender = PERSON, files: { name: string; bytes: Uint8Array }[] = []) =>
    buildMessageEds(m, sender, files, { testMode: true, herstellerId: '12345', datenLieferant: 'Musterfrau' });
/** The names of the elements in the payload, in order. */
const elements = (xml: string) =>
    [...xml.slice(xml.indexOf('<Nutzdaten>')).matchAll(/<([A-Z]\w+)/g)].map((m) => m[1]).slice(1);

export default async () => {
    await describe('what a message to the tax office needs', async () => {
        const problems = (m: Partial<MessageContent>, sender = PERSON) => messageProblems(message(m), sender, TODAY);

        await it('says nothing about a complete one', async () => {
            const complete: Partial<MessageContent>[] = [
                {},
                { type: 'documents', subject: null, text: null, files: [file('a.pdf')] },
                { type: 'documents', subject: null, text: 'Es gibt keine Belege.' },
                { type: 'extension', subject: null, details: { extendTo: '2026-09-30' } },
                { type: 'objection', details: { noticeDate: '2026-04-20' } },
                { type: 'objection-supplement', details: { noticeDate: '2026-04-20', supplement: 'widen' } },
                { type: 'objection-withdrawal', subject: null, text: null, details: { noticeDate: '2026-04-20' } },
            ];
            for (const m of complete) expect([m.type, problems(m)]).toStrictEqual([m.type, []]);
        });

        await it('names what is missing', async () => {
            expect(problems({ subject: ' ', text: null })).toStrictEqual([
                'The subject is missing.',
                'The text is missing.',
            ]);
            expect(problems({ type: 'documents', text: null })).toStrictEqual([
                'Attach a document, or write that there is none.',
            ]);
            expect(problems({ type: 'extension', text: null })).toStrictEqual([
                'The reasons are missing.',
                'Say until when you need more time.',
            ]);
            expect(problems({ type: 'extension', details: { extendTo: TODAY } })[0]).toContain('in the future');
            expect(problems({ type: 'objection' })).toStrictEqual(['The date on the notice is missing.']);
            expect(problems({ type: 'objection-supplement', details: { noticeDate: '2026-04-20' } })[0]).toContain(
                'what the supplement does',
            );
        });

        await it('knows which return has no notice of its own', async () => {
            const objection = { type: 'objection' as const, details: { noticeDate: '2026-04-20' } };
            expect(problems({ ...objection, kind: 'euer' })[0]).toContain('no notice for the EÜR');
            expect(problems({ ...objection, kind: 'dauerfrist' })[0]).toContain('no message about this kind');
        });

        await it('takes documents for this year and 13 back', async () => {
            const of = (period: string) => problems({ type: 'documents', period }).length;
            expect([of('2026-Q1'), of('2013'), of('2012'), of('2027')]).toStrictEqual([0, 0, 1, 1]);
        });

        await it('keeps the limits of the attachments', async () => {
            const files = (list: ReturnType<typeof file>[]) => problems({ files: list });
            expect(files(Array.from({ length: 20 }, (_v, i) => file(`${i}.pdf`)))).toStrictEqual([]);
            expect(files(Array.from({ length: 21 }, (_v, i) => file(`${i}.pdf`)))[0]).toContain('At most 20');
            expect(files([file('a.pdf', 10_000_000), file('b.pdf', 10_000_000)])).toStrictEqual([]);
            expect(files(['a', 'b', 'c', 'd'].map((n) => file(n, 9_700_000)))[0]).toContain('38.7 MB');
            expect(files([file('a.pdf'), file('a.pdf')])).toStrictEqual(['Two files are called “a.pdf”.']);
            expect(files([file('x'.repeat(51))])[0]).toContain('as a file name');
            expect(
                problems({
                    type: 'objection-withdrawal',
                    details: { noticeDate: '2026-04-20' },
                    files: [file('a.pdf')],
                }),
            ).toStrictEqual(['A withdrawal takes no attachments.']);
        });

        await it('asks for what the tax office has to know about the sender', async () => {
            const { idNumber: _id, birthDate: _birth, ...unknown } = PERSON;
            expect(problems({ type: 'documents' }, unknown)[0]).toContain('tax ID, date of birth');
            expect(problems({}, { ...PERSON, houseNumber: undefined })[0]).toContain('address with house number');
            // A partnership has neither, and handing in documents asks for no address.
            expect(problems({ type: 'documents' }, { person: 'other', taxNumber: '1', lastName: 'X' })).toStrictEqual(
                [],
            );
        });

        await it('takes only a PDF that can be opened', async () => {
            expect(fileProblem('a.pdf', pdf())).toBe(null);
            expect(fileProblem('a.jpg', new Uint8Array([0xff, 0xd8]))).toContain('not a PDF');
            expect(fileProblem('a.pdf', pdf('trailer << /Encrypt 5 0 R >>'))).toContain('password');
            expect(fileProblem('a.pdf', new Uint8Array(0))).toContain('not a PDF');
        });

        await it('gives a file a name ELSTER takes', async () => {
            expect(attachmentName('Rechnung – Büro 🖨.pdf')).toBe('Rechnung - Büro.pdf');
            expect(attachmentName('x'.repeat(80)).length).toBe(50);
            expect(attachmentName('🖨')).toBe('Beleg.pdf');
        });

        await it('loses no word of the text and names what cannot be sent', async () => {
            expect(mehrzeilig(' Zeile „1“ – …\r\n\tZeile 2 ')).toBe('Zeile "1" - ...\n Zeile 2');
            expect(untransmittable('Größe\n5 € ✓ ✓ 😀'.normalize()).join('')).toContain('✓');
            expect(problems({ text: 'Erledigt ✓' })).toStrictEqual(['ELSTER does not take these characters: ✓']);
        });
    });

    await describe('the XML of a message to the tax office', async () => {
        await it('names the form, the tax office and the test', async () => {
            const xml = build(message());
            for (const part of [
                '<Verfahren>ElsterNachricht</Verfahren>',
                '<DatenArt>SonstigeNachrichten</DatenArt>',
                '<Vorgang>send-Auth</Vorgang>',
                '<Testmerker>700000004</Testmerker>',
                '<Empfaenger id="F">2318</Empfaenger>',
                'xmlns="http://finkonsens.de/elster/elsternachricht/sonstigenachrichten/v22" version="22"',
                '<Steuernummer>2318081508152</Steuernummer>',
                '<Text>Erste Zeile\nZweite Zeile</Text>',
                '<Telefon>04721/12345</Telefon>',
            ]) {
                expect(xml).toContain(part);
            }
            expect(messageDatenartVersion('message')).toBe('SonstigeNachrichten_22');
            expect([messagePlugin('documents'), messagePlugin('objection-withdrawal')]).toStrictEqual([
                'checkElsterNachricht',
                'checkEinspruch',
            ]);
        });

        await it('hands in documents', async () => {
            const m = message({ type: 'documents', kind: 'ustva', period: '2026-Q1', files: [file('a.pdf')] });
            const xml = build(m, PERSON, [{ name: 'a.pdf', bytes: pdf() }]);
            expect(elements(xml)).toStrictEqual(
                (
                    'Belegnachreichung Ordnungsbegriff Steuernummer Persoenliche_Daten Person_A SteuerpflichtigerTyp ' +
                    'Vorname Name Identifikationsnummer Geburtsdatum Belege Jahr Zeitraum Text Steuerarten Steuerart ' +
                    'Anhaenge Rueckmeldung RueckmeldungGewuenscht Anhang Dateibezeichnung Dateityp Dateiinhalt'
                ).split(' '),
            );
            expect(xml).toContain('<Geburtsdatum>03.02.1980</Geburtsdatum>');
            expect(xml).toContain('<Zeitraum>41</Zeitraum>');
            expect(xml).toContain('<Steuerart>200</Steuerart>');
            expect(xml).toContain(`<Dateiinhalt>${btoa('%PDF-1.7')}</Dateiinhalt>`);
        });

        await it('asks for more time, for a firm without personal data', async () => {
            const xml = build(message({ type: 'extension', kind: 'gewst', details: { extendTo: '2026-09-30' } }), FIRM);
            expect(elements(xml)).toStrictEqual(
                (
                    'Fristverlaengerung Steuernummer Begruendung Bearbeitungsart Steuerpflichtiger SteuerpflichtigerTyp ' +
                    'Name Adresse StrAdrInl Strasse Hausnummer Postleitzahl Ort AntragFuerVZ Jahr Fristbis Steuerarten Steuerart'
                ).split(' '),
            );
            expect(xml).toContain('<Name>Muster &amp; Söhne GbR</Name>');
            expect(xml).toContain('<Bearbeitungsart>maschinell</Bearbeitungsart>');
            expect(xml).toContain('<Fristbis>30.09.2026</Fristbis>');
        });

        await it('objects to a notice', async () => {
            const details = { noticeDate: '2026-04-20', suspension: 'full' as const };
            const xml = build(message({ type: 'objection', details }));
            expect(elements(xml)).toStrictEqual(
                (
                    'Einspruch Ordnungsbegriff Steuernummer Einspruchsfuehrer Id Name Vorname Adresse StrAdrInl Strasse ' +
                    'Hausnummer Hausnummernzusatz Postleitzahl Ort Kontakt Telefon Verwaltungsakt VaId Jahr ' +
                    'Verwaltungsakt_Datum AdV Begruendungen Begruendung Schlagwort Text AdV_aktiv'
                ).split(' '),
            );
            expect(xml).toContain('<VaId>11</VaId>');
            expect(xml).toContain('<Verwaltungsakt_Datum>20.04.2026</Verwaltungsakt_Datum>');
            expect(xml).toContain('<AdV>v</AdV>');
            // Without the wish, both marks are gone: ELSTER refuses one without the other.
            const plain = build(message({ type: 'objection', details: { noticeDate: '2026-04-20' } }));
            expect(plain).toContain('<AdV>k</AdV>');
            expect(plain).not.toContain('AdV_aktiv');
        });

        await it('adds to an objection and takes it back', async () => {
            const ticket = 'eh18036z6wkeow6h785tf2taqgfgt8pz';
            const details = { noticeDate: '2026-04-20', supplement: 'widen' as const, objectionTicket: ticket };
            const more = build(message({ type: 'objection-supplement', details }));
            expect(elements(more).slice(0, 5).join(' ')).toBe(
                'EinspruchNachtrag Einspruch ArtNachtrag ETidUrspruenglicherEinspruch Ordnungsbegriff',
            );
            expect(more).toContain('<ArtNachtrag>103</ArtNachtrag>');
            const back = build(
                message({ type: 'objection-withdrawal', details: { ...details, objectionTicket: 'x' } }),
            );
            expect(elements(back).slice(0, 4).join(' ')).toBe(
                'EinspruchRuecknahme Einspruch RuecknahmeVollstaendig Ordnungsbegriff',
            );
            for (const absent of ['AdV', 'Begruendung', 'ETid']) expect(back).not.toContain(absent);
        });

        await it('shows the sentences of an ERiC answer, not its XML', async () => {
            const xml =
                '<EricBearbeiteVorgang><FehlerRegelpruefung><Code>1</Code><Text>Der Name &quot;x&quot; fehlt.</Text>' +
                '</FehlerRegelpruefung><n:Text> Bitte prüfen. </n:Text></EricBearbeiteVorgang>';
            expect(ericTexts(xml)).toStrictEqual(['Der Name "x" fehlt.', 'Bitte prüfen.']);
            expect(ericText(' kein XML ')).toBe('kein XML');
            expect(ericText(undefined)).toBe('');
        });

        await it('reads the period of the register', async () => {
            expect(['2025', '2026-Q3', '2026-04'].map(zeitraumCode)).toStrictEqual([undefined, '43', '04']);
        });
    });
};
