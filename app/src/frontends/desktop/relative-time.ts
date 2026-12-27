/** How long ago something was, in the few words a row has room for. */

import { _, fmt } from './i18n.ts';

export function relativeTime(then: number, now = Date.now()): string {
    const mins = Math.max(0, Math.round((now - then) / 60_000));
    if (mins < 1) return _('just now');
    if (mins < 60) return fmt(_('{n} min ago'), { n: mins });
    const hours = Math.round(mins / 60);
    return hours < 24 ? fmt(_('{n} h ago'), { n: hours }) : fmt(_('{n} d ago'), { n: Math.round(hours / 24) });
}
