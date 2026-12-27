/** <BhMailverlaufGroup> — the attempts to send an invoice by mail, the latest first. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { deDateTime } from '../../../core/lib/format.ts';
import type { OutgoingInvoiceSummary } from '../../../core/presenters/rechnungen.ts';
import type { InvoiceMailRecord } from '@steuererklaerung/store';
import { _, fmt } from '../i18n.ts';
import { reads } from '../read/index.ts';
import Template from './mailverlauf-group.blp?template';
import { BhTextRow } from './text-row.ts';
import { GroupRows, markup } from './util.ts';

function attemptRow({ at, result, to, subject, error }: InvoiceMailRecord): BhTextRow {
    const sent = result === 'sent';
    const recipients = fmt(_('to {recipients}'), { recipients: to.join(', ') });
    return new BhTextRow(
        `${deDateTime(at)} · ${sent ? _('sent') : _('failed')}`,
        sent ? [recipients, subject].filter(Boolean).join(' · ') : (error ?? _('Error')),
    );
}

export class BhMailverlaufGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass({ GTypeName: 'BhMailverlaufGroup', Template }, this);
    }

    private readonly rows = new GroupRows(this);

    /** `incomplete` says why the back-end's own sending is not listed here. */
    async load(
        entityId: string,
        { id, number }: OutgoingInvoiceSummary,
        incomplete: string | undefined,
    ): Promise<void> {
        const attempts = await reads.invoiceMails(entityId, { id, number }).catch(() => null);
        // The history never stands in the way of the invoice.
        if (!attempts) return this.set_visible(false);
        this.set_visible(true);
        this.set_description(markup(incomplete ?? (attempts.length ? '' : _('Not sent by email yet.'))));
        this.rows.clear();
        for (const attempt of attempts) this.rows.add(attemptRow(attempt));
    }
}
