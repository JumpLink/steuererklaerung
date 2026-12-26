/**
 * What happens to a filing after it was sent: the tax office asks something, the notice arrives, and
 * the next return has to do something differently. Each open entry has its place in the deadlines view,
 * the calendar feed and the reminder; a note for the next return shows up when that return is prepared.
 */

import { randomUUID } from 'node:crypto';

import {
    addFilingDocument,
    addFilingEvent,
    entityIdAliases,
    type FilingDocumentRole,
    type FilingEvent,
    type FilingEventPatch,
    type FilingEventType,
    getFiling,
    listFilingDocuments,
    listFilingEvents as listFilingEventsRepo,
    type NewFilingEvent,
    removeFilingEvent as removeFilingEventRepo,
    updateFilingEvent as updateFilingEventRepo,
    upsertFiling,
} from '@steuererklaerung/store';

import { einspruchsfrist } from '../elster/einspruchsfrist.ts';
import type { Hinweis } from '../elster/hinweise.ts';
import { abgabeLabel } from '../elster/splitbuchung.ts';
import { daysBetween } from '../invoices/recurring.ts';
import { _, fmt } from '../lib/i18n.ts';
import { listFilings } from './filings.ts';
import { withLedger } from './ledger-scope.ts';
import { manifestEntities } from './steuerzahlungen.ts';

const today = (): string => new Date().toISOString().slice(0, 10);

const DOCUMENT_ROLE: Record<FilingEventType, FilingDocumentRole> = {
    query: 'schreiben',
    notice: 'bescheid',
    'next-year': 'sonstiges',
};

export interface RecordFilingEventInput extends Omit<NewFilingEvent, 'id'> {
    /** Only for a notice: what the tax office assessed, in EUR (signed, negative = refund). */
    assessedAmount?: number;
}

function requireDates(...dates: (string | null | undefined)[]): void {
    for (const date of dates) {
        if (date == null) continue;
        const parsed = new Date(`${date}T00:00:00Z`);
        if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
            throw new Error(fmt(_('“{date}” is not a date. Use YYYY-MM-DD.'), { date }));
        }
    }
}

/**
 * Add an entry to a filing. The letter is attached to the filing as well, and the assessed amount goes
 * to the register, where it is compared with the declared one.
 */
export function recordFilingEvent(input: RecordFilingEventInput): FilingEvent {
    const { assessedAmount, ...event } = input;
    requireDates(event.date, event.dueDate);
    if (assessedAmount !== undefined && event.type !== 'notice') {
        throw new Error(_('Only a notice has an assessed amount.'));
    }
    if (event.type === 'next-year' && !event.note?.trim()) {
        throw new Error(_('Say what the next return has to do differently.'));
    }
    const dueDate = event.dueDate ?? (event.type === 'notice' ? einspruchsfrist(event.date) : null);
    const at = new Date().toISOString();
    return withLedger((db) => {
        const { entityId, kind, period, documentRef } = event;
        if (!getFiling(db, entityId, kind, period)) {
            throw new Error(
                fmt(_('{filing} is not recorded as filed for {entity}. Record the filing first.'), {
                    filing: abgabeLabel(kind, period),
                    entity: entityId,
                }),
            );
        }
        // A letter that is attached already keeps the role the person gave it.
        if (documentRef && listFilingDocuments(db, { entityId, kind, period, documentRef }).length === 0) {
            addFilingDocument(db, { entityId, kind, period, documentRef, role: DOCUMENT_ROLE[event.type] }, at);
        }
        if (assessedAmount !== undefined) {
            upsertFiling(db, { entityId, kind, period, assessedAmount, assessedAt: event.date }, at);
        }
        return addFilingEvent(db, { ...event, dueDate, id: `fe_${randomUUID()}` }, at);
    });
}

/** Move the deadline, change the note, close an entry (`closedAt`) or open it again (`closedAt: null`). */
export function updateFilingEvent(id: string, patch: FilingEventPatch): FilingEvent {
    requireDates(patch.dueDate, patch.closedAt);
    const updated = withLedger((db) => updateFilingEventRepo(db, id, patch, new Date().toISOString()));
    if (!updated) throw new Error(fmt(_('There is no filing event “{id}”.'), { id }));
    return updated;
}

/** Returns true if an entry was removed. The letter stays attached to the filing. */
export function removeFilingEvent(id: string): boolean {
    return withLedger((db) => removeFilingEventRepo(db, id));
}

/** An entry with what a list shows about it. */
export interface FilingEventItem extends FilingEvent {
    entityName: string;
    /** The filing, e.g. "USt-Jahreserklärung 2025". */
    filing: string;
    /** Days until the deadline (negative = overdue); null without a deadline or when closed. */
    daysUntil: number | null;
    overdue: boolean;
}

/** The entries by deadline, those without one last. */
export function listFilingEvents(
    opts: { entityId?: string; kind?: string; period?: string; open?: boolean; today?: string } = {},
): FilingEventItem[] {
    const events = withLedger((db) => listFilingEventsRepo(db, opts));
    if (events.length === 0) return [];
    const entities = manifestEntities();
    return events
        .map((event) => {
            const daysUntil =
                event.dueDate && !event.closedAt ? daysBetween(opts.today ?? today(), event.dueDate) : null;
            return {
                ...event,
                entityName: entities.find((e) => e.ids.includes(event.entityId))?.entityName ?? event.entityId,
                filing: abgabeLabel(event.kind, event.period),
                daysUntil,
                overdue: daysUntil != null && daysUntil < 0,
            };
        })
        .sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'));
}

/** A filed return a letter can be about. */
export interface FilingChoice {
    entityId: string;
    kind: string;
    period: string;
    label: string;
}

/** The filed returns a letter can be about, newest period first. */
export function filingChoices(): FilingChoice[] {
    const entities = manifestEntities();
    return listFilings()
        .filter((f) => f.filedAt)
        .map(({ entityId, kind, period }) => {
            const name = entities.find((e) => e.ids.includes(entityId))?.entityName ?? entityId;
            return { entityId, kind, period, label: `${abgabeLabel(kind, period)} · ${name}` };
        });
}

/** The open notes on earlier returns, as findings to clear before the return of `year` goes out. */
export function nextYearHinweise(entityId: string, year: number): Hinweis[] {
    const ids = entityIdAliases(entityId);
    return withLedger((db) => listFilingEventsRepo(db, { open: true }))
        .filter((e) => e.type === 'next-year' && ids.includes(e.entityId) && Number(e.period.slice(0, 4)) < year)
        .map((e) => ({
            key: `next-year:${e.id}`,
            level: 'tipp',
            title: fmt(_('Noted for this return: {filing}'), { filing: abgabeLabel(e.kind, e.period) }),
            text: e.note ?? '',
            status: 'befund',
            handlungen: [{ id: 'fristen', label: _('Open deadlines'), target: { art: 'ansicht', ansicht: 'fristen' } }],
        }));
}
