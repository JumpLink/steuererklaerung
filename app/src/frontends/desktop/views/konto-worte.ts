/** How the accounts view words a connected account. */

import { deDate } from '../../../core/lib/format.ts';
import type { AccountSyncReport, ConnectionInfo } from '../../../core/presenters/konten.ts';
import { _, _n, fmt } from '../i18n.ts';

const SOURCE_LABEL: Record<string, string> = {
    qonto: 'Qonto',
    fints: 'FinTS',
    camt: _('CAMT file'),
    paypal: 'PayPal',
};

export const sourceLabel = ({ source }: ConnectionInfo): string => SOURCE_LABEL[source] ?? source;

/** How long ago the last sync was; "never" when there was none. */
function syncedLabel(iso?: string): string {
    if (!iso) return _('never');
    const then = new Date(iso).getTime();
    if (Number.isNaN(then)) return deDate(iso);
    const secs = Math.max(0, Math.round((Date.now() - then) / 1000));
    if (secs < 60) return _('just now');
    const mins = Math.round(secs / 60);
    if (mins < 60) return fmt(_n('{n} minute ago', '{n} minutes ago', mins), { n: mins });
    const hours = Math.round(mins / 60);
    if (hours < 24) return fmt(_n('{n} hour ago', '{n} hours ago', hours), { n: hours });
    const days = Math.round(hours / 24);
    if (days <= 7) return fmt(_n('{n} day ago', '{n} days ago', days), { n: days });
    return fmt(_('on {date}'), { date: deDate(iso) });
}

/** When a live account was synced, or which days an imported file covers. */
export function freshness({ live, lastSyncedAt, firstDate, lastDate, count }: ConnectionInfo): string {
    if (live) return fmt(_('Synced {when}'), { when: syncedLabel(lastSyncedAt) });
    if (firstDate && lastDate)
        return fmt(_('Imported {range}'), { range: `${deDate(firstDate)} – ${deDate(lastDate)}` });
    return fmt(_n('{n} transaction', '{n} transactions', count), { n: count });
}

/** The result of a sync in one line; the reports are those of this account only. */
export function syncSummary(account: ConnectionInfo, reports: readonly AccountSyncReport[]): string {
    const label = sourceLabel(account);
    if (reports.length === 0) return fmt(_('{label}: nothing to sync'), { label });
    const failed = reports.filter((r) => r.error);
    if (failed.length)
        return fmt(_('{label}: error — {errors}'), { label, errors: failed.map((r) => r.error).join(' · ') });
    const added = reports.reduce((n, r) => n + r.added, 0);
    const updated = reports.reduce((n, r) => n + r.updated, 0);
    return fmt(_('{label}: +{added} new · {updated} updated'), { label, added, updated });
}
