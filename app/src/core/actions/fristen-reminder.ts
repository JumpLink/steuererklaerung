/**
 * Fristen-Wächter — what a reminder about open Paperless items SAYS, and the calendar feed for them.
 *
 * Pure on purpose, like the recurring-invoice reminder: delivery (desktop notification, file) is a
 * separate concern in the CLI; the wording is business logic and is tested as such. The data comes
 * from {@link listOpenItems}.
 */

import { _, _n, fmt } from '../lib/i18n.ts';
import { filingEventLabel } from '../elster/filing-event-label.ts';
import type { FilingEventItem } from './filing-events.ts';
import type { OpenItem } from './fristen.ts';
import type { IcsEvent } from './ics.ts';
import type { SteuerTermin } from '../elster/steuertermine.ts';
import type { OffeneSteuerzahlung } from '../elster/steuerzahlungen.ts';

/** Days before the due date at which the calendar alarm fires. */
export const FRISTEN_ALARM_DAYS = 3;

/** How many items the notification lists before it summarises the rest. */
const MAX_LINES = 5;

/** What the reminder needs to know about a deadline. */
export type ReminderItem = Omit<OpenItem, 'id' | 'dataScope'> & { id: string | number };

/** An open letter, notice or note of a filing as an item of the reminder. */
export function reminderItem(event: FilingEventItem): ReminderItem {
    return {
        id: event.id,
        correspondent: filingEventLabel(event.type),
        title: `${event.entityName}: ${event.filing}`,
        amount: null,
        dueDate: event.dueDate,
        daysUntil: event.daysUntil,
        overdue: event.overdue,
    };
}

export interface FristenReminder {
    /** Overdue first, then soonest due — only items that need action inside the lead window. */
    items: ReminderItem[];
    overdue: number;
    dueSoon: number;
    /** One line: how many, how many of them late. */
    title: string;
    /** One line per item (capped), then a "… and n more" line if needed. */
    lines: string[];
    /** `lines` joined — what most notification APIs want. */
    body: string;
}

/** German money formatting, so the reminder reads like the documents it is about. */
function formatAmount(value: number): string {
    const [whole, cents] = Math.abs(value).toFixed(2).split('.');
    const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return `${value < 0 ? '-' : ''}${grouped},${cents} €`;
}

function label(item: ReminderItem): string {
    return [item.correspondent, item.title].filter(Boolean).join(' — ') || `#${item.id}`;
}

/**
 * Build the reminder for everything overdue or due within `leadDays`. Undated items never qualify:
 * without a date there is nothing to be late for.
 *
 * Returns `null` when nothing needs action, so a caller cannot notify about an empty list.
 */
export function buildFristenReminder(items: ReminderItem[], opts: { leadDays?: number } = {}): FristenReminder | null {
    const lead = opts.leadDays ?? 7;
    const actionable = items
        .filter((i) => i.dueDate != null && i.daysUntil != null && i.daysUntil <= lead)
        .sort((a, b) => (a.dueDate! < b.dueDate! ? -1 : a.dueDate! > b.dueDate! ? 1 : 0));
    if (actionable.length === 0) return null;

    const overdue = actionable.filter((i) => i.overdue).length;
    const dueSoon = actionable.length - overdue;
    let title = fmt(_n('{n} deadline', '{n} deadlines', actionable.length), { n: actionable.length });
    if (overdue > 0) title += fmt(_(', {n} overdue'), { n: overdue });
    if (dueSoon > 0) title += fmt(_(', {n} in {days} days or sooner'), { n: dueSoon, days: lead });

    const lines = actionable.slice(0, MAX_LINES).map((i) => {
        const mark = i.overdue ? _('OVERDUE') : _('due soon');
        const amount = i.amount != null ? `  ${formatAmount(i.amount)}` : '';
        return `${mark}  ${i.dueDate}${amount}  ${label(i)}`;
    });
    if (actionable.length > MAX_LINES) lines.push(fmt(_('… and {n} more'), { n: actionable.length - MAX_LINES }));

    return { items: actionable, overdue, dueSoon, title, lines, body: lines.join('\n') };
}

/**
 * One all-day event per DATED open item, on its real due date. The UID comes from the Paperless id,
 * so re-running the export updates the entry instead of duplicating it. Overdue items keep their
 * due date and are marked in the summary.
 */
export function buildFristenIcsEvents(items: OpenItem[]): IcsEvent[] {
    const events: IcsEvent[] = [];
    for (const i of items) {
        if (!i.dueDate) continue;
        const amount = i.amount != null ? ` · ${formatAmount(i.amount)}` : '';
        events.push({
            uid: `openitem-${i.id}`,
            date: i.dueDate,
            summary: `${i.overdue ? `${_('OVERDUE')}: ` : ''}${_('[Open]')} ${label(i)}${amount}`,
            description: i.title ?? undefined,
            alarmDaysBefore: FRISTEN_ALARM_DAYS,
        });
    }
    return events;
}

/** The alarm of a tax return: a return takes longer than a transfer. */
const TAX_RETURN_ALARM_DAYS = 7;

/**
 * The tax side of the calendar: every return that is not filed yet, every filed amount that is not
 * paid yet, and every open letter or notice with a deadline. An amount whose due date only the assessment names has no date, and so no event.
 */
export function buildTaxIcsEvents(
    returns: SteuerTermin[],
    payments: OffeneSteuerzahlung[],
    letters: FilingEventItem[],
): IcsEvent[] {
    return [
        ...returns
            .filter((r) => !r.status)
            .map((r) => ({
                uid: r.key,
                date: r.dueDate,
                summary: `${_('[Tax]')} ${r.entityName}: ${r.label}`,
                description: r.note,
                alarmDaysBefore: TAX_RETURN_ALARM_DAYS,
            })),
        ...payments.flatMap((p) =>
            p.dueDate
                ? [
                      {
                          uid: p.key,
                          date: p.dueDate,
                          summary: `${_('[Tax payment]')} ${p.entityName}: ${p.label} · ${formatAmount(p.amount)}`,
                          description: p.note,
                          alarmDaysBefore: FRISTEN_ALARM_DAYS,
                      },
                  ]
                : [],
        ),
        ...letters.flatMap((l) =>
            l.dueDate
                ? [
                      {
                          uid: l.id,
                          date: l.dueDate,
                          summary: `${_('[Tax]')} ${l.entityName}: ${filingEventLabel(l.type)} — ${l.filing}`,
                          description: l.note ?? undefined,
                          alarmDaysBefore: TAX_RETURN_ALARM_DAYS,
                      },
                  ]
                : [],
        ),
    ];
}
