/**
 * The ELSTER XML of a message to the tax office (Verfahren `ElsterNachricht`). What must be in it is
 * checked before, see `messageProblems` in tax-office-message.ts.
 *
 * The element order is the one of the schemas, which differs between the forms: Belegnachreichung puts
 * the first name before the last name and knows no address, the objection keeps the tax number in an
 * element of its own.
 */

import { Buffer } from 'node:buffer';

import type { TaxOfficeMessageDetails } from '@steuererklaerung/store';

import { buildEdsEnvelope } from './eds-envelope.ts';
import { freitext, mehrzeilig } from './freitext.ts';
import { bufaFromElsterSteuernummer, toElsterSteuernummer } from './steuernummer.ts';
import {
    type MessageContent,
    messageForm,
    type MessageSender,
    returnCodes,
    zeitraumCode,
} from './tax-office-message.ts';
import { leaf, pad, wrap } from './xml-format.ts';

const NS = 'http://finkonsens.de/elster/elsternachricht';
const NS_ANHAENGE = 'http://finkonsens.de/elster/anhaenge/simple/v3';

/** Where the payload starts inside the envelope. */
const TOP = 16;

/** The Transferticket has 32 characters; a ticket from another system does not fit the field. */
const TICKET_RE = /^[0-9a-z]{32}$/;

export interface MessageEnvelope {
    testMode: boolean;
    herstellerId?: string;
    datenLieferant?: string;
}

/** `YYYY-MM-DD` → `TT.MM.JJJJ` */
const deDate = (iso: string): string => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

/** A leaf only when there is something to say. */
const some = (indent: number, name: string, value: string | undefined): string =>
    value ? leaf(indent, name, value) : '';

/** ELSTER takes digits and `+ , - . /` here, no spaces or brackets. */
const phoneNumber = (phone: string | undefined): string | undefined =>
    phone?.replace(/[^0-9+,\-./]/g, '').slice(0, 20) || undefined;

const personType = (sender: MessageSender): string => (sender.person === 'natural' ? 'NatPerson' : 'NichtNatPerson');

function address(indent: number, sender: MessageSender): string {
    const house = /^(\d{1,5})\s*(.*)$/.exec((sender.houseNumber ?? '').trim());
    return wrap(
        indent,
        'Adresse',
        wrap(
            indent + 4,
            'StrAdrInl',
            some(indent + 8, 'Strasse', freitext(sender.street ?? '', 72)) +
                some(indent + 8, 'Hausnummer', house?.[1]) +
                some(indent + 8, 'Hausnummernzusatz', freitext(house?.[2] ?? '', 20)) +
                some(indent + 8, 'Postleitzahl', sender.zip) +
                some(indent + 8, 'Ort', freitext(sender.city ?? '', 72)),
        ),
    );
}

/** `Steuerpflichtiger` of SonstigeNachrichten and Fristverlaengerung. */
function taxpayer(sender: MessageSender): string {
    const at = TOP + 8;
    return wrap(
        TOP + 4,
        'Steuerpflichtiger',
        leaf(at, 'SteuerpflichtigerTyp', personType(sender)) +
            some(at, 'IdNr', sender.idNumber) +
            leaf(at, 'Name', freitext(sender.lastName, 72)) +
            some(at, 'Vorname', freitext(sender.firstName ?? '', 72)) +
            some(at, 'Telefon', phoneNumber(sender.phone)) +
            address(at, sender),
    );
}

function documentsForm(m: MessageContent, sender: MessageSender, steuernummer: string): string {
    const at = TOP + 8;
    return (
        wrap(TOP + 4, 'Ordnungsbegriff', leaf(at, 'Steuernummer', steuernummer)) +
        wrap(
            TOP + 4,
            'Persoenliche_Daten',
            wrap(
                at,
                'Person_A',
                leaf(at + 4, 'SteuerpflichtigerTyp', personType(sender)) +
                    some(at + 4, 'Vorname', freitext(sender.firstName ?? '', 72)) +
                    leaf(at + 4, 'Name', freitext(sender.lastName, 72)) +
                    some(at + 4, 'Identifikationsnummer', sender.idNumber) +
                    some(at + 4, 'Geburtsdatum', sender.birthDate && deDate(sender.birthDate)),
            ),
        ) +
        wrap(
            TOP + 4,
            'Belege',
            leaf(at, 'Jahr', m.period.slice(0, 4)) +
                some(at, 'Zeitraum', zeitraumCode(m.period)) +
                some(at, 'Text', mehrzeilig(m.text ?? '')) +
                wrap(at, 'Steuerarten', leaf(at + 4, 'Steuerart', returnCodes(m.kind)?.steuerart ?? '')),
        )
    );
}

function messageForms(m: MessageContent, sender: MessageSender, steuernummer: string): string {
    const at = TOP + 8;
    return (
        leaf(TOP + 4, 'Steuernummer', steuernummer) +
        taxpayer(sender) +
        wrap(
            TOP + 4,
            'Inhalt',
            leaf(at, 'Betreff', freitext(m.subject ?? '', 99)) + leaf(at, 'Text', mehrzeilig(m.text ?? '')),
        )
    );
}

function extensionForm(m: MessageContent, sender: MessageSender, steuernummer: string): string {
    const at = TOP + 8;
    return (
        leaf(TOP + 4, 'Steuernummer', steuernummer) +
        leaf(TOP + 4, 'Begruendung', mehrzeilig(m.text ?? '')) +
        leaf(TOP + 4, 'Bearbeitungsart', m.details.byPerson ? 'personell' : 'maschinell') +
        taxpayer(sender) +
        wrap(
            TOP + 4,
            'AntragFuerVZ',
            leaf(at, 'Jahr', m.period.slice(0, 4)) +
                some(at, 'Zeitraum', zeitraumCode(m.period)) +
                leaf(at, 'Fristbis', deDate(m.details.extendTo ?? '')) +
                wrap(at, 'Steuerarten', leaf(at + 4, 'Steuerart', returnCodes(m.kind)?.steuerart ?? '')),
        )
    );
}

const ADV: Record<NonNullable<TaxOfficeMessageDetails['suspension']>, string> = { none: 'k', full: 'v', partial: 't' };

const ART_NACHTRAG: Record<NonNullable<TaxOfficeMessageDetails['supplement']>, string> = {
    reasons: '102',
    widen: '103',
    narrow: '104',
    several: '105',
};

/** What the objection, its supplement and its withdrawal have in common, at `at`. */
function objectionBody(at: number, m: MessageContent, sender: MessageSender, steuernummer: string): string {
    const suspension = m.details.suspension ?? 'none';
    const withdrawal = m.type === 'objection-withdrawal';
    const phone = phoneNumber(sender.phone);
    return (
        wrap(at, 'Ordnungsbegriff', leaf(at + 4, 'Steuernummer', steuernummer)) +
        wrap(
            at,
            'Einspruchsfuehrer',
            some(at + 4, 'Id', sender.idNumber) +
                leaf(at + 4, 'Name', freitext(sender.lastName, 72)) +
                some(at + 4, 'Vorname', freitext(sender.firstName ?? '', 72)) +
                address(at + 4, sender) +
                (phone ? wrap(at + 4, 'Kontakt', leaf(at + 8, 'Telefon', phone)) : ''),
        ) +
        wrap(
            at,
            'Verwaltungsakt',
            leaf(at + 4, 'VaId', returnCodes(m.kind)?.verwaltungsakt ?? '') +
                leaf(at + 4, 'Jahr', m.period.slice(0, 4)) +
                some(at + 4, 'Zeitraum', zeitraumCode(m.period)) +
                leaf(at + 4, 'Verwaltungsakt_Datum', deDate(m.details.noticeDate ?? '')) +
                (withdrawal ? '' : leaf(at + 4, 'AdV', ADV[suspension])),
        ) +
        (withdrawal
            ? ''
            : wrap(
                  at,
                  'Begruendungen',
                  wrap(
                      at + 4,
                      'Begruendung',
                      leaf(at + 8, 'Schlagwort', freitext(m.subject ?? '', 99)) +
                          leaf(at + 8, 'Text', mehrzeilig(m.text ?? '')) +
                          (suspension === 'none' ? '' : leaf(at + 8, 'AdV_aktiv', 'X')),
                  ),
              ))
    );
}

/** The two later steps name the objection they are about, in an element of their own. */
function objectionStep(m: MessageContent, sender: MessageSender, steuernummer: string): string {
    const at = TOP + 8;
    const ticket = m.details.objectionTicket?.trim();
    return wrap(
        TOP + 4,
        'Einspruch',
        (m.type === 'objection-withdrawal'
            ? leaf(at, 'RuecknahmeVollstaendig', 'X')
            : leaf(at, 'ArtNachtrag', ART_NACHTRAG[m.details.supplement ?? 'reasons'])) +
            some(at, 'ETidUrspruenglicherEinspruch', ticket && TICKET_RE.test(ticket) ? ticket : undefined) +
            objectionBody(at, m, sender, steuernummer),
    );
}

function form(m: MessageContent, sender: MessageSender, steuernummer: string): string {
    switch (m.type) {
        case 'documents':
            return documentsForm(m, sender, steuernummer);
        case 'message':
            return messageForms(m, sender, steuernummer);
        case 'extension':
            return extensionForm(m, sender, steuernummer);
        case 'objection':
            return objectionBody(TOP + 4, m, sender, steuernummer);
        case 'objection-supplement':
        case 'objection-withdrawal':
            return objectionStep(m, sender, steuernummer);
    }
}

function attachments(files: readonly { name: string; bytes: Uint8Array }[]): string {
    if (files.length === 0) return '';
    const at = TOP + 4;
    return (
        `${pad(TOP)}<Anhaenge xmlns="${NS_ANHAENGE}" version="3">\n` +
        // Required as soon as there is an attachment, and only `true` is taken.
        wrap(at, 'Rueckmeldung', leaf(at + 4, 'RueckmeldungGewuenscht', 'true')) +
        files
            .map(({ name, bytes }) =>
                wrap(
                    at,
                    'Anhang',
                    leaf(at + 4, 'Dateibezeichnung', name) +
                        leaf(at + 4, 'Dateityp', 'application/pdf') +
                        leaf(at + 4, 'Dateiinhalt', Buffer.from(bytes).toString('base64')),
                ),
            )
            .join('') +
        `${pad(TOP)}</Anhaenge>\n`
    );
}

/** The complete `<Elster>` document of one message. `files` are the bytes of `message.files`, by name. */
export function buildMessageEds(
    message: MessageContent,
    sender: MessageSender,
    files: readonly { name: string; bytes: Uint8Array }[],
    envelope: MessageEnvelope,
): string {
    const { datenArt, version } = messageForm(message.type);
    const root = message.type === 'message' ? 'Nachricht' : datenArt;
    const steuernummer = toElsterSteuernummer(sender.taxNumber);
    return buildEdsEnvelope({
        verfahren: 'ElsterNachricht',
        datenArt,
        vorgang: 'send-Auth',
        testMode: envelope.testMode,
        herstellerId: envelope.herstellerId,
        datenLieferant: envelope.datenLieferant,
        empfaenger: bufaFromElsterSteuernummer(steuernummer),
        nutzdaten:
            `${pad(TOP)}<${root} xmlns="${NS}/${datenArt.toLowerCase()}/v${version}" version="${version}">\n` +
            form(message, sender, steuernummer) +
            `${pad(TOP)}</${root}>\n` +
            attachments(files),
    });
}
