/** What the window shows about the messages to the tax office. */

import { listFilings } from '../actions/filings.ts';
import type { FilingChoice } from '../actions/filing-events.ts';
import { getEricStatus } from '../actions/elster/eric-status.ts';
import { listSteuertermine } from '../actions/steuertermine.ts';
import { manifestEntities } from '../actions/steuerzahlungen.ts';
import { listTaxOfficeMessages, type TaxOfficeMessageView } from '../actions/tax-office-messages.ts';
import { taxOfficeSender } from '../actions/tax-office-sender.ts';
import { abgabeLabel } from '../elster/splitbuchung.ts';
import { returnCodes } from '../elster/tax-office-message.ts';
import { sendingDevice, type SendingDevice } from './absenden.ts';

/** Sent messages stay in the list for this long; `list_tax_office_messages` has all of them. */
const SHOWN_DAYS = 365;

/** The drafts and what was sent in the last year, newest first. */
export function recentTaxOfficeMessages(today = new Date()): TaxOfficeMessageView[] {
    const from = new Date(today.getTime() - SHOWN_DAYS * 86_400_000).toISOString().slice(0, 10);
    return listTaxOfficeMessages().filter((m) => m.status !== 'sent' || (m.sentAt ?? '') >= from);
}

/** The first day of a period: `2025`, `2025-Q3` or `2025-07`. */
function begins(period: string): string {
    const [year, part] = period.split('-');
    const month = part?.startsWith('Q') ? Number(part.slice(1)) * 3 - 2 : Number(part ?? 1);
    return `${year}-${String(month).padStart(2, '0')}-01`;
}

/** The returns a message can be about: those in the register, and those of a period that has begun. Newest first. */
export function messageFilings(today = new Date().toISOString().slice(0, 10)): FilingChoice[] {
    const entities = manifestEntities();
    const nameOf = (id: string) => entities.find((e) => e.ids.includes(id))?.entityName ?? id;
    const due = listSteuertermine({ today }).filter((t) => begins(t.period) <= today);
    const found = new Map<string, FilingChoice>();
    for (const { entityId, kind, period } of [...listFilings(), ...due]) {
        const key = [entityId, kind, period].join('|');
        if (!returnCodes(kind) || found.has(key)) continue;
        found.set(key, { entityId, kind, period, label: `${abgabeLabel(kind, period)} · ${nameOf(entityId)}` });
    }
    return [...found.values()].sort((a, b) => b.period.localeCompare(a.period) || a.label.localeCompare(b.label));
}

/** One message with who sends it. */
export interface TaxOfficeMessageData {
    message: TaxOfficeMessageView;
    /** The main device, when this one holds a copy. */
    device: SendingDevice | null;
    /** There is an ERiC where the message is sent from. */
    ericAvailable: boolean;
    keystorePath?: string;
}

export async function loadTaxOfficeMessage(id: string): Promise<TaxOfficeMessageData | null> {
    const message = listTaxOfficeMessages().find((m) => m.id === id);
    if (!message) return null;
    const device = await sendingDevice(message.entityId);
    if (device) return { message, device, ericAvailable: device.eric?.available === true };
    const { ericHome, keystorePath } = senderSettings(message.entityId);
    return { message, device, ericAvailable: (await getEricStatus(ericHome)).available, keystorePath };
}

/** Without a sender the message says so among its problems. */
export function senderSettings(entityId: string): { ericHome?: string; keystorePath?: string } {
    try {
        return taxOfficeSender(entityId);
    } catch {
        return {};
    }
}
