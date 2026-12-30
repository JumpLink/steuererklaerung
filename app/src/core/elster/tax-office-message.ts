/**
 * Messages to the tax office about a filing: which ELSTER form carries which message, and what has to
 * be there before ERiC is asked. The limits come from the Jahresdokumentation of each form and the
 * Entwicklerhandbuch, ch. 5.4.11 (ERiC 44.3.6.0); see docs/agents/eric.md, „Messages to the tax office".
 */

import type { TaxOfficeMessage, TaxOfficeMessageDetails, TaxOfficeMessageType } from '@steuererklaerung/store';

import { _, fmt } from '../lib/i18n.ts';
import { freitext, mehrzeilig, untransmittable } from './freitext.ts';

/** What of a message goes to the tax office. */
export type MessageContent = Pick<
    TaxOfficeMessage,
    'kind' | 'period' | 'type' | 'subject' | 'text' | 'details' | 'files'
>;

/** Who writes, as the tax office knows them. */
export interface MessageSender {
    /** `natural` = a person, `other` = a partnership or company. */
    person: 'natural' | 'other';
    /** Steuernummer, regional or with 13 digits. */
    taxNumber: string;
    /** Identifikationsnummer of a person. */
    idNumber?: string;
    firstName?: string;
    lastName: string;
    /** YYYY-MM-DD */
    birthDate?: string;
    street?: string;
    /** With its suffix, e.g. `12a`. */
    houseNumber?: string;
    zip?: string;
    city?: string;
    phone?: string;
}

interface MessageForm {
    datenArt: string;
    version: number;
}

const FORMS: Record<TaxOfficeMessageType, MessageForm> = {
    documents: { datenArt: 'Belegnachreichung', version: 24 },
    message: { datenArt: 'SonstigeNachrichten', version: 22 },
    extension: { datenArt: 'Fristverlaengerung', version: 22 },
    objection: { datenArt: 'Einspruch', version: 23 },
    'objection-supplement': { datenArt: 'EinspruchNachtrag', version: 2 },
    'objection-withdrawal': { datenArt: 'EinspruchRuecknahme', version: 2 },
};

export const messageForm = (type: TaxOfficeMessageType): MessageForm => FORMS[type];

/** ERiC datenartVersion of a message, e.g. `Belegnachreichung_24`. */
export function messageDatenartVersion(type: TaxOfficeMessageType): string {
    const { datenArt, version } = FORMS[type];
    return `${datenArt}_${version}`;
}

/**
 * The ERiC plugin that checks a message. Unlike a return, whose plugin is named after its
 * datenartVersion, one plugin holds every version of these forms.
 */
export function messagePlugin(type: TaxOfficeMessageType): string {
    return isObjection(type) ? 'checkEinspruch' : 'checkElsterNachricht';
}

export const isObjection = (type: TaxOfficeMessageType): boolean => type.startsWith('objection');

interface ReturnCodes {
    /** Steuerart of the return in Belegnachreichung and Fristverlaengerung. */
    steuerart: string;
    /** Verwaltungsakt (`VaId`) an objection is against; an EÜR has no notice of its own. */
    verwaltungsakt?: string;
}

/** The returns of the register as the message forms number them. */
const RETURNS: Record<string, ReturnCodes> = {
    est: { steuerart: '0030', verwaltungsakt: '11' },
    euer: { steuerart: '2150' },
    feststellung: { steuerart: '1811', verwaltungsakt: '25' },
    gewst: { steuerart: '1840', verwaltungsakt: '34' },
    'ust-jahr': { steuerart: '0200', verwaltungsakt: '69' },
    ustva: { steuerart: '200', verwaltungsakt: '72' },
};

export const returnCodes = (kind: string): ReturnCodes | undefined => RETURNS[kind];

/** `2025-Q2` → 42, `2025-03` → 03, `2025` → none. */
export function zeitraumCode(period: string): string | undefined {
    const quarter = /-Q([1-4])$/.exec(period);
    if (quarter) return `4${quarter[1]}`;
    return /-(\d{2})$/.exec(period)?.[1];
}

export const MAX_SUBJECT = 99;
export const MAX_TEXT = 15000;
export const MAX_FILES = 20;
export const MAX_FILE_NAME = 50;
export const MAX_FILE_BYTES = 10_485_760;
export const MAX_FILES_BYTES = 38_700_000;
/** Checked by the tax office only after it took the message, so the app can only say it. */
export const MAX_FILE_PAGES = 100;

/**
 * What the person has to have read before attachments go out. The wording is prescribed
 * (Entwicklerhandbuch ch. 5.4.11, as of 19.12.2019) and stays German in every language of the app.
 */
export const ATTACHMENT_NOTICE = [
    'Ihre Anhänge werden auf den Servern der Finanzverwaltung automatisiert auf schadhafte Inhalte (z. B. Viren, Trojaner, etc.) geprüft. Zudem werden zum Schutz der Systeme in der Finanzverwaltung aktive Inhalte (z. B. interaktive Elemente, Schaltflächen, sich selbständig aktualisierende Texte) aus allen Anhängen entfernt.',
    'Sollte einer Ihrer Anhänge bei der Prüfung als schadhaft identifiziert werden, wird dieser gelöscht und gelangt nicht zur Bearbeitung in das Finanzamt. Weitere Anhänge, die nicht als schadhaft identifiziert wurden, werden nicht gelöscht. Jede Löschung eines Anhangs wird im System der Finanzverwaltung dokumentiert und der zuständige Bearbeiter im Finanzamt erhält die Information, dass der Anhang gelöscht wurde. Der Bearbeiter kann daraufhin nochmals mit Ihnen in Kontakt treten und den Anhang beispielsweise postalisch anfordern. Eine Kontaktaufnahme von Ihrer Seite ist daher nicht erforderlich und führt zu keiner Beschleunigung des Prozesses.',
    'Die Löschung eines Anhangs oder die Entfernung aktiver Elemente hat keine Auswirkung auf das eigentliche Formular oder den Antrag. Ausschließlich das eingereichte Formular oder der Antrag sind für eine Fristwahrung relevant. Da digitale Dokumente änderbar sind, stellen sie lediglich ein Mittel der Glaubhaftmachung dar. Bitte verwahren Sie daher weiterhin das Original.',
].join('\n\n');

/** The name a file gets when the person gave none: as ELSTER takes it, and still ending in `.pdf`. */
export function attachmentName(title: string): string {
    const base = freitext(title.replace(/\.pdf$/i, ''), MAX_FILE_NAME - 4);
    return `${base || 'Beleg'}.pdf`;
}

/** Why these bytes cannot be attached, or null. */
export function fileProblem(name: string, bytes: Uint8Array): string | null {
    const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
    if (text(0, 5) !== '%PDF-') {
        return fmt(_('“{name}” is not a PDF. The tax office takes only PDF files.'), { name });
    }
    if (bytes.length > MAX_FILE_BYTES) {
        return fmt(_('“{name}” is larger than 10 MB.'), { name });
    }
    if (includesAscii(bytes, '/Encrypt')) {
        return fmt(_('“{name}” is protected with a password. The tax office cannot open it.'), { name });
    }
    return null;
}

function includesAscii(bytes: Uint8Array, needle: string): boolean {
    const codes = [...needle].map((c) => c.charCodeAt(0));
    for (let at = bytes.indexOf(codes[0]); at !== -1; at = bytes.indexOf(codes[0], at + 1)) {
        if (codes.every((code, i) => bytes[at + i] === code)) return true;
    }
    return false;
}

function contentProblems(m: MessageContent, today: string): string[] {
    const out: string[] = [];
    const codes = RETURNS[m.kind];
    const year = Number(m.period.slice(0, 4));
    const thisYear = Number(today.slice(0, 4));

    if (!codes) out.push(_('ELSTER takes no message about this kind of return.'));
    else if (isObjection(m.type) && !codes.verwaltungsakt) {
        out.push(
            _('There is no notice for the EÜR alone. Object to the notice of the income tax or the profit assessment.'),
        );
    }
    if (m.type === 'documents' && (year > thisYear || year < thisYear - 13)) {
        out.push(_('Documents can be handed in for this year and the 13 years before.'));
    }

    const needsSubject = m.type === 'message' || m.type === 'objection' || m.type === 'objection-supplement';
    const needsText = needsSubject || m.type === 'extension';
    if (needsSubject && !m.subject?.trim()) out.push(_('The subject is missing.'));
    if (needsText && !m.text?.trim()) {
        out.push(
            isObjection(m.type) || m.type === 'extension' ? _('The reasons are missing.') : _('The text is missing.'),
        );
    }
    if (m.type === 'documents' && !m.text?.trim() && m.files.length === 0) {
        out.push(_('Attach a document, or write that there is none.'));
    }
    if (mehrzeilig(m.subject ?? '').length > MAX_SUBJECT) {
        out.push(fmt(_('The subject is longer than {max} characters.'), { max: MAX_SUBJECT }));
    }
    if (mehrzeilig(m.text ?? '').length > MAX_TEXT) {
        out.push(fmt(_('The text is longer than {max} characters.'), { max: MAX_TEXT }));
    }
    const refused = untransmittable(`${m.subject ?? ''}${m.text ?? ''}`);
    if (refused.length > 0) {
        out.push(fmt(_('ELSTER does not take these characters: {list}'), { list: refused.join(' ') }));
    }
    return out;
}

function detailProblems(m: MessageContent, today: string): string[] {
    const out: string[] = [];
    const { extendTo, noticeDate, suspension, supplement } = m.details;
    if (m.type === 'extension') {
        if (!extendTo) out.push(_('Say until when you need more time.'));
        else if (extendTo <= today) out.push(_('The new deadline has to be in the future.'));
    }
    if (isObjection(m.type)) {
        if (!noticeDate) out.push(_('The date on the notice is missing.'));
        else if (noticeDate > today) out.push(_('The date on the notice is in the future.'));
    }
    if (m.type === 'objection-supplement') {
        if (!supplement) out.push(_('Say what the supplement does to the objection.'));
        if (supplement === 'narrow' && (suspension ?? 'none') !== 'none') {
            out.push(_('Whoever narrows an objection cannot ask to suspend payment for that point.'));
        }
    }
    return out;
}

function filesProblems(m: MessageContent): string[] {
    const out: string[] = [];
    if (m.files.length === 0) return out;
    if (m.type === 'objection-withdrawal') out.push(_('A withdrawal takes no attachments.'));
    if (m.files.length > MAX_FILES) out.push(fmt(_('At most {max} files can go along.'), { max: MAX_FILES }));
    if (m.files.reduce((sum, f) => sum + f.size, 0) > MAX_FILES_BYTES) {
        out.push(_('All files together are larger than 38.7 MB.'));
    }
    const names = m.files.map((f) => f.name);
    for (const name of new Set(names.filter((n, i) => names.indexOf(n) !== i))) {
        out.push(fmt(_('Two files are called “{name}”.'), { name }));
    }
    for (const name of names) {
        if (!name.trim() || name.length > MAX_FILE_NAME || untransmittable(name).length > 0) {
            out.push(
                fmt(_('ELSTER does not take “{name}” as a file name. Use at most {max} usual characters.'), {
                    name,
                    max: MAX_FILE_NAME,
                }),
            );
        }
    }
    return out;
}

function senderProblems(type: TaxOfficeMessageType, sender: MessageSender): string[] {
    const missing: string[] = [];
    if (!sender.taxNumber) missing.push(_('tax number'));
    if (!sender.lastName.trim()) missing.push(_('name'));
    if (sender.person === 'natural') {
        if (!sender.idNumber && !isObjection(type)) missing.push(_('tax ID'));
        if (!sender.birthDate && type === 'documents') missing.push(_('date of birth'));
    }
    // The one form without an address.
    if (
        type !== 'documents' &&
        !(sender.street && /^[1-9]\d{0,4}/.test(sender.houseNumber ?? '') && sender.zip && sender.city)
    ) {
        missing.push(_('address with house number'));
    }
    if (missing.length === 0) return [];
    return [
        fmt(_('The settings lack what the tax office needs to know about you: {list}.'), { list: missing.join(', ') }),
    ];
}

/** Leave out what this kind of message does not carry, so a changed type keeps no hidden rest. */
export function detailsFor(type: TaxOfficeMessageType, d: TaxOfficeMessageDetails): TaxOfficeMessageDetails {
    const { extendTo, byPerson, noticeDate, suspension, supplement, objectionTicket } = d;
    const wanted: TaxOfficeMessageDetails =
        type === 'extension'
            ? { extendTo, byPerson }
            : type === 'objection'
              ? { noticeDate, suspension }
              : type === 'objection-supplement'
                ? { noticeDate, suspension, supplement, objectionTicket }
                : type === 'objection-withdrawal'
                  ? { noticeDate, objectionTicket }
                  : {};
    return Object.fromEntries(Object.entries(wanted).filter(([, v]) => v !== undefined));
}

/** Everything that keeps the message from being sent, in words for the person. Empty = nothing. */
export function messageProblems(m: MessageContent, sender: MessageSender, today: string): string[] {
    return [
        ...contentProblems(m, today),
        ...detailProblems(m, today),
        ...filesProblems(m),
        ...senderProblems(m.type, sender),
    ];
}
