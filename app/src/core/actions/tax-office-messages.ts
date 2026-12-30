/**
 * Messages to the tax office about a filing: receipts it asked for, a free text, more time, and the
 * objection against a notice. A draft is written and checked by anybody; only the person sends it.
 *
 * The sending keeps the rules of a return (submit.ts): a test carries the Testmerker and is thrown away
 * by ELSTER, a live one needs `allowLive`, is latched as `submitting` before the one call, and stays there
 * when nobody can say whether it arrived. What the person has read is what goes out: a live send names the
 * fingerprint it showed.
 */

import { createHash, randomUUID } from 'node:crypto';

import type { EricSendResult, EricValidationResult, SendXmlOptions } from '@steuererklaerung/eric';
import {
    addFilingDocument,
    type FilingEvent,
    getFiling,
    getFilingEvent,
    getTaxOfficeMessage,
    listFilingDocuments,
    listTaxOfficeMessages as listTaxOfficeMessagesRepo,
    putTaxOfficeMessage,
    removeTaxOfficeMessage as removeTaxOfficeMessageRepo,
    setTaxOfficeMessageState,
    type TaxOfficeMessage,
    type TaxOfficeMessageDetails,
    type TaxOfficeMessageFile,
    type TaxOfficeMessageType,
    updateFilingEvent,
} from '@steuererklaerung/store';

import { einspruchsfrist } from '../elster/einspruchsfrist.ts';
import { abgabeLabel } from '../elster/splitbuchung.ts';
import {
    ATTACHMENT_NOTICE,
    attachmentName,
    fileProblem,
    isObjection,
    messageDatenartVersion,
    messagePlugin,
    messageProblems,
} from '../elster/tax-office-message.ts';
import { buildMessageEds } from '../elster/tax-office-message-xml.ts';
import { _, fmt } from '../lib/i18n.ts';
import { ericText } from '../elster/eric-texts.ts';
import { providerDocumentId } from './document-ref.ts';
import { applyEricHome, getEricStatus } from './elster/eric-status.ts';
import { isPrivacyAcknowledged } from './elster/privacy-ack.ts';
import { hasPlaceholderHerstellerId, mayHaveTransmitted, type SubmitMode } from './elster/submit.ts';
import { withLedger } from './ledger-scope.ts';
import { resolveEntityDms } from './link-candidates.ts';
import { manifestEntities } from './steuerzahlungen.ts';
import { taxOfficeSender } from './tax-office-sender.ts';

const now = (): string => new Date().toISOString();
const today = (): string => now().slice(0, 10);

/** A message with what a view shows about it. The protocol of the server stays in the ledger. */
export interface TaxOfficeMessageView extends Omit<TaxOfficeMessage, 'serverProtocol'> {
    entityName: string;
    /** The filing, e.g. "Einkommensteuererklärung 2025". */
    filing: string;
    /** What keeps it from being sent. Empty for one that is sent. */
    problems: string[];
    /** What to know before sending it, among it the texts ELSTER prescribes. */
    notes: string[];
    /** Names exactly this content; a live send has to give it. */
    fingerprint: string;
}

const sha256 = (data: Uint8Array | string): string => createHash('sha256').update(data).digest('hex');

function fingerprintOf(m: TaxOfficeMessage): string {
    const { entityId, kind, period, type, subject, text, details, files } = m;
    const sorted = Object.fromEntries(Object.entries(details).sort(([a], [b]) => a.localeCompare(b)));
    return sha256(
        JSON.stringify([
            [entityId, kind, period, type, subject, text],
            sorted,
            files.map((f) => [f.documentRef, f.name, f.sha256]),
        ]),
    );
}

/** The last day to object: the one the person entered with the notice, else the estimate. */
function objectionDeadline(m: TaxOfficeMessage, event: FilingEvent | null): string | null {
    if (event?.dueDate) return event.dueDate;
    const { noticeDate } = m.details;
    if (!noticeDate || noticeDate < '2025-01-01') return null;
    return einspruchsfrist(noticeDate);
}

function notesOf(m: TaxOfficeMessage, event: FilingEvent | null): string[] {
    const notes: string[] = [];
    if (m.type === 'objection') {
        const deadline = objectionDeadline(m, event);
        if (deadline && deadline < today()) {
            notes.push(
                fmt(
                    _(
                        'The objection period ended on {date}. After that an objection only counts if you missed it through no fault of your own (§ 110 AO) — say so in the reasons.',
                    ),
                    { date: deadline },
                ),
            );
        } else if (deadline) {
            notes.push(
                fmt(_('The objection has to arrive by {date}. Check the date in the notice.'), { date: deadline }),
            );
        }
    }
    if ((m.details.suspension ?? 'none') !== 'none' && isObjection(m.type)) {
        notes.push(
            _(
                'Suspending payment needs reasons (§ 361 AO). If the objection fails, the suspended amount costs interest (§ 237 AO).',
            ),
        );
    }
    if (m.type === 'objection-withdrawal') {
        notes.push(_('The objection is withdrawn completely. It can only be lodged again while the period runs.'));
    }
    if (m.type === 'extension' && m.details.byPerson) {
        notes.push(_('A person decides about it, which takes longer than the automatic check.'));
    }
    if (m.files.length > 0) {
        notes.push(
            _(
                'A request or an objection belongs in the text, not in a file: a file can be deleted by the virus check.',
            ),
        );
        notes.push(ATTACHMENT_NOTICE);
    }
    return notes;
}

function problemsOf(m: TaxOfficeMessage): string[] {
    try {
        return messageProblems(m, taxOfficeSender(m.entityId).sender, today());
    } catch (err) {
        return [err instanceof Error ? err.message : String(err)];
    }
}

function toView(m: TaxOfficeMessage, event: FilingEvent | null): TaxOfficeMessageView {
    const { serverProtocol: _protocol, ...rest } = m;
    return {
        ...rest,
        entityName: manifestEntities().find((e) => e.ids.includes(m.entityId))?.entityName ?? m.entityId,
        filing: abgabeLabel(m.kind, m.period),
        problems: m.status === 'draft' ? problemsOf(m) : [],
        notes: m.status === 'draft' ? notesOf(m, event) : [],
        fingerprint: fingerprintOf(m),
    };
}

function requireMessage(id: string): { message: TaxOfficeMessage; event: FilingEvent | null } {
    return withLedger((db) => {
        const message = getTaxOfficeMessage(db, id);
        if (!message) throw new Error(fmt(_('There is no message “{id}”.'), { id }));
        return { message, event: message.eventId ? getFilingEvent(db, message.eventId) : null };
    });
}

export interface MessageFileInput {
    documentRef: string;
    /** What the tax office reads as its name; the title of the document when omitted. */
    name?: string;
}

export interface WriteTaxOfficeMessageInput {
    /** Change this draft instead of writing a new one. */
    id?: string;
    entityId: string;
    kind: string;
    period: string;
    type: TaxOfficeMessageType;
    subject?: string;
    text?: string;
    details?: TaxOfficeMessageDetails;
    /** The letter or notice it answers. */
    eventId?: string;
    files?: MessageFileInput[];
}

async function readFile(entityId: string, documentRef: string): Promise<{ title: string; bytes: Uint8Array }> {
    const { provider } = resolveEntityDms(entityId);
    const id = providerDocumentId(provider, documentRef);
    const [doc, file] = await Promise.all([provider.get(id), provider.getFile(id)]);
    if (!doc || !file) throw new Error(fmt(_('The document “{ref}” was not found.'), { ref: documentRef }));
    return { title: doc.title || documentRef, bytes: file.bytes };
}

async function takeFiles(entityId: string, files: readonly MessageFileInput[]): Promise<TaxOfficeMessageFile[]> {
    const out: TaxOfficeMessageFile[] = [];
    for (const { documentRef, name: given } of files) {
        const { title, bytes } = await readFile(entityId, documentRef);
        const name = given?.trim() || attachmentName(title);
        const problem = fileProblem(name, bytes);
        if (problem) throw new Error(problem);
        out.push({ documentRef, name, sha256: sha256(bytes), size: bytes.length });
    }
    return out;
}

/** Leave out what this kind of message does not carry, so a changed type keeps no hidden rest. */
function detailsFor(type: TaxOfficeMessageType, d: TaxOfficeMessageDetails): TaxOfficeMessageDetails {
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

/** Write a draft or change one. It may be incomplete: `problems` says what is missing. */
export async function writeTaxOfficeMessage(input: WriteTaxOfficeMessageInput): Promise<TaxOfficeMessageView> {
    const files = await takeFiles(input.entityId, input.files ?? []);
    const { saved, event } = withLedger((db) => {
        const before = input.id ? getTaxOfficeMessage(db, input.id) : null;
        if (input.id && !before) throw new Error(fmt(_('There is no message “{id}”.'), { id: input.id }));
        if (before && before.status !== 'draft') throw new Error(_('A message that was sent cannot be changed.'));
        const event = input.eventId ? getFilingEvent(db, input.eventId) : null;
        if (input.eventId && !event) {
            throw new Error(fmt(_('There is no filing event “{id}”.'), { id: input.eventId }));
        }
        const details = detailsFor(input.type, input.details ?? {});
        if (isObjection(input.type) && !details.noticeDate && event?.type === 'notice') details.noticeDate = event.date;
        const saved = putTaxOfficeMessage(
            db,
            {
                id: input.id ?? `tm_${randomUUID()}`,
                entityId: input.entityId,
                kind: input.kind,
                period: input.period,
                type: input.type,
                subject: input.subject?.trim() || null,
                text: input.text?.trim() || null,
                details,
                eventId: input.eventId ?? null,
                files,
            },
            now(),
        );
        return { saved, event };
    });
    return toView(saved, event);
}

/** The messages, newest first. */
export function listTaxOfficeMessages(
    opts: { entityId?: string; kind?: string; period?: string; status?: string } = {},
): TaxOfficeMessageView[] {
    const rows = withLedger((db) =>
        listTaxOfficeMessagesRepo(db, opts).map((message) => ({
            message,
            event: message.eventId ? getFilingEvent(db, message.eventId) : null,
        })),
    );
    return rows.map(({ message, event }) => toView(message, event));
}

/** Returns true if a draft was removed. What was sent is kept: it is the proof. */
export function removeTaxOfficeMessage(id: string): boolean {
    return withLedger((db) => {
        const message = getTaxOfficeMessage(db, id);
        if (message && message.status !== 'draft') throw new Error(_('A message that was sent is kept.'));
        return removeTaxOfficeMessageRepo(db, id);
    });
}

/** The calls into ERiC. */
export interface MessageEric {
    validateXml(xml: string, datenartVersion: string): EricValidationResult;
    sendXml(xml: string, datenartVersion: string, opts: SendXmlOptions): EricSendResult;
}

/** Replaced in the tests, which never load ERiC. */
export const messageEricDeps: { status: typeof getEricStatus; load: () => Promise<MessageEric> } = {
    status: getEricStatus,
    load: async () => {
        const { validateXml, sendXml } = await import('@steuererklaerung/eric');
        return { validateXml, sendXml };
    },
};

interface Prepared {
    xml: string;
    datenartVersion: string;
    keystorePath?: string;
    eric: MessageEric;
}

/** Build the XML of a draft and make sure an ERiC is there that knows the form. Throws otherwise. */
async function prepare(message: TaxOfficeMessage, mode: SubmitMode): Promise<Prepared> {
    const settings = taxOfficeSender(message.entityId);
    const problems = messageProblems(message, settings.sender, today());
    if (problems.length > 0) throw new Error(problems.join('\n'));

    const files: { name: string; bytes: Uint8Array }[] = [];
    for (const { documentRef, name, sha256: expected } of message.files) {
        const { bytes } = await readFile(message.entityId, documentRef);
        if (sha256(bytes) !== expected) {
            throw new Error(fmt(_('“{name}” has changed since it was attached. Attach it again.'), { name }));
        }
        files.push({ name, bytes });
    }
    const xml = buildMessageEds(message, settings.sender, files, {
        testMode: mode === 'test',
        herstellerId: settings.herstellerId,
        datenLieferant: settings.datenLieferant,
    });

    applyEricHome({ eric_home: settings.ericHome });
    const status = await messageEricDeps.status(settings.ericHome);
    if (!status.available) {
        throw new Error(_('ERiC library not available — install/import the system library (see the accounts view).'));
    }
    const plugin = messagePlugin(message.type);
    if (status.plugins.length > 0 && !status.plugins.includes(plugin)) {
        throw new Error(
            fmt(
                _(
                    'This ERiC has no plugin for messages to the tax office ({plugin}). Choose a complete ERiC in the settings.',
                ),
                {
                    plugin,
                },
            ),
        );
    }
    return {
        xml,
        datenartVersion: messageDatenartVersion(message.type),
        keystorePath: settings.keystorePath,
        eric: await messageEricDeps.load(),
    };
}

/** What a check or a send came to. */
export interface TaxOfficeMessageResult {
    ok: boolean;
    message: string;
    transferTicket: string | null;
    view: TaxOfficeMessageView;
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

function result(
    id: string,
    ok: boolean,
    message: string,
    transferTicket: string | null = null,
): TaxOfficeMessageResult {
    const current = requireMessage(id);
    return { ok, message, transferTicket, view: toView(current.message, current.event) };
}

/** Check a draft with ERiC on this computer. Nothing is sent. */
export async function checkTaxOfficeMessage(id: string): Promise<TaxOfficeMessageResult> {
    const { message } = requireMessage(id);
    if (message.status !== 'draft') return result(id, true, _('This message was sent already.'));
    try {
        const { eric, xml, datenartVersion } = await prepare(message, 'test');
        const checked = eric.validateXml(xml, datenartVersion);
        if (!checked.valid) {
            return result(
                id,
                false,
                fmt(_('ERiC validation failed: {error}'), { error: ericText(checked.fehler) || _('(no error text)') }),
            );
        }
        const hints = checked.hinweise ? `\n${ericText(checked.hinweise)}` : '';
        return result(id, true, _('ELSTER would take this message.') + hints);
    } catch (err) {
        return result(id, false, errorText(err));
    }
}

export interface SendTaxOfficeMessageInput {
    id: string;
    mode: SubmitMode;
    pin: string;
    keystorePath?: string;
    /** Required for a live send. */
    allowLive?: boolean;
    /** The {@link TaxOfficeMessageView.fingerprint} the person has read. Required for a live send. */
    fingerprint?: string;
}

function sendBlocker(message: TaxOfficeMessage, input: SendTaxOfficeMessageInput): string | null {
    if (message.status === 'submitting') {
        return _('The last attempt did not finish. Look in Mein ELSTER whether it arrived, then settle it here.');
    }
    if (message.status === 'sent') return _('This message was sent already.');
    if (!isPrivacyAcknowledged()) {
        return _(
            'The privacy notice of the tax administration has not been confirmed yet — read and confirm it first (the app shows it before sending; in the terminal: `steuer acknowledge_privacy`).',
        );
    }
    if (input.mode === 'test') return null;
    if (input.allowLive !== true) return _('A live submission requires the explicit confirmation (allowLive).');
    if (input.fingerprint !== fingerprintOf(message)) {
        return _('The message has changed since you read it. Read it again before you send it.');
    }
    return null;
}

/** Send a draft. Only the person calls this, with the PIN. */
export async function sendTaxOfficeMessage(input: SendTaxOfficeMessageInput): Promise<TaxOfficeMessageResult> {
    const { id, mode } = input;
    const { message } = requireMessage(id);
    const live = mode === 'live';
    const blocker = sendBlocker(message, input);
    if (blocker) return result(id, false, blocker);

    let prepared: Prepared;
    try {
        prepared = await prepare(message, mode);
        if (hasPlaceholderHerstellerId(prepared.xml)) {
            throw new Error(_('There is no ELSTER Hersteller-ID. Enter one in the settings.'));
        }
        // Before the latch: a message ERiC refuses here never leaves the computer.
        const checked = prepared.eric.validateXml(prepared.xml, prepared.datenartVersion);
        if (!checked.valid) {
            throw new Error(
                fmt(_('ERiC validation failed: {error}'), { error: checked.fehler || _('(no error text)') }),
            );
        }
    } catch (err) {
        return result(id, false, errorText(err));
    }
    const keystorePath = input.keystorePath?.trim() || prepared.keystorePath;
    if (!keystorePath) {
        return result(id, false, _('No certificate path (.pfx) configured — store it in the settings or pass it in.'));
    }

    const setState = (state: Parameters<typeof setTaxOfficeMessageState>[2]) =>
        withLedger((db) => setTaxOfficeMessageState(db, id, state, now()));
    if (live) setState({ status: 'submitting' });

    let sent: EricSendResult;
    try {
        sent = prepared.eric.sendXml(prepared.xml, prepared.datenartVersion, {
            keystorePath,
            pin: input.pin,
            allowLive: live,
        });
    } catch (err) {
        // Nobody can say how far a live one came, so the latch stays.
        return result(id, false, fmt(_('Sending failed: {error}'), { error: errorText(err) }));
    }
    if (!sent.ok) {
        const unclear = live && mayHaveTransmitted(sent.returnCode);
        if (live && !unclear) setState({ status: 'draft' });
        return result(
            id,
            false,
            unclear
                ? fmt(
                      _(
                          'The transfer broke off (code {code}), and it is not clear whether the message arrived. Look in Mein ELSTER, then settle it here.',
                      ),
                      { code: sent.returnCode },
                  )
                : fmt(_('ERiC refused the submission (code {code}): {error}'), {
                      code: sent.returnCode,
                      error: ericText(sent.fehler).slice(0, 500),
                  }),
        );
    }
    if (!live)
        return result(id, true, _('The test went through. ELSTER throws it away, nothing has reached the tax office.'));

    const ticket = sent.transferticket || null;
    setState({
        status: 'sent',
        transferTicket: ticket,
        serverProtocol: sent.serverantwortXml || null,
        sentAt: today(),
    });
    return result(id, true, afterSending(message, ticket), ticket);
}

const answers = (type: TaxOfficeMessageType, event: FilingEvent): boolean =>
    (event.type === 'query' && (type === 'documents' || type === 'message')) ||
    (event.type === 'notice' && type === 'objection');

/**
 * What a sent message changes here: its files belong to the filing, and the letter it answers is dealt
 * with. The message is out, so a failure is told and not thrown.
 */
function afterSending(message: TaxOfficeMessage, ticket: string | null): string {
    const sent = fmt(_('Sent to the tax office. Transferticket: {ticket}'), { ticket: ticket ?? _('(none)') });
    const { entityId, kind, period, files, eventId, type } = message;
    try {
        withLedger((db) => {
            if (getFiling(db, entityId, kind, period)) {
                for (const { documentRef } of files) {
                    if (listFilingDocuments(db, { entityId, kind, period, documentRef }).length > 0) continue;
                    // Kept in German like every note the register gets by itself.
                    const note = `An das Finanzamt übermittelt am ${today()}`;
                    addFilingDocument(db, { entityId, kind, period, documentRef, role: 'sonstiges', note }, now());
                }
            }
            const event = eventId ? getFilingEvent(db, eventId) : null;
            if (event && !event.closedAt && answers(type, event)) {
                updateFilingEvent(db, event.id, { closedAt: today() }, now());
            }
        });
        return sent;
    } catch (err) {
        return `${sent}\n${fmt(_('The filing could not be updated: {error}'), { error: errorText(err) })}`;
    }
}

/** Say what became of a message whose transfer broke off, after looking in Mein ELSTER. */
export function settleTaxOfficeMessage(input: {
    id: string;
    arrived: boolean;
    transferTicket?: string;
}): TaxOfficeMessageResult {
    const { message } = requireMessage(input.id);
    if (message.status !== 'submitting') throw new Error(_('Nothing is open about this message.'));
    const ticket = input.transferTicket?.trim() || null;
    withLedger((db) =>
        setTaxOfficeMessageState(
            db,
            message.id,
            input.arrived ? { status: 'sent', transferTicket: ticket, sentAt: today() } : { status: 'draft' },
            now(),
        ),
    );
    return input.arrived
        ? result(message.id, true, afterSending(message, ticket), ticket)
        : result(message.id, true, _('The message is a draft again and can be sent.'));
}
