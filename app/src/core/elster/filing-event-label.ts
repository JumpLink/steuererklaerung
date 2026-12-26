import type { FilingEventType } from '@steuererklaerung/store/model';

import { _ } from '../lib/i18n.ts';

/** What an entry is, for a list or a calendar. */
export function filingEventLabel(type: FilingEventType): string {
    if (type === 'query') return _('Letter from the tax office');
    if (type === 'notice') return _('Tax notice');
    return _('For the next return');
}
