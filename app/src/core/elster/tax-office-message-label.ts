import type { TaxOfficeMessageDetails, TaxOfficeMessageType } from '@steuererklaerung/store/model';

import { _ } from '../lib/i18n.ts';

/** What a message to the tax office is, for a list or a choice. */
export function taxOfficeMessageLabel(type: TaxOfficeMessageType): string {
    return {
        documents: _('Hand in documents'),
        message: _('Message'),
        extension: _('Ask for more time'),
        objection: _('Objection'),
        'objection-supplement': _('Add to an objection'),
        'objection-withdrawal': _('Withdraw an objection'),
    }[type];
}

export function suspensionLabel(suspension: NonNullable<TaxOfficeMessageDetails['suspension']>): string {
    return {
        none: _('Do not suspend payment'),
        full: _('Suspend the whole payment'),
        partial: _('Suspend part of the payment'),
    }[suspension];
}

export function supplementLabel(supplement: NonNullable<TaxOfficeMessageDetails['supplement']>): string {
    return {
        reasons: _('Gives the reasons'),
        widen: _('Widens the objection'),
        narrow: _('Narrows the objection'),
        several: _('Several of these'),
    }[supplement];
}
