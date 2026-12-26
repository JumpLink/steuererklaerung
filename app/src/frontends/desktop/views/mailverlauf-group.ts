/** <BhMailverlaufGroup> — the attempts to send an invoice by mail, the latest first. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { loadInvoiceMailHistory, withLegacySent } from '../../../core/actions/send-invoice-email.ts';
import { loadRecurringInvoices } from '../../../core/config/index.ts';
import { deDateTime } from '../../../core/lib/format.ts';
import type { OutgoingInvoiceSummary } from '../../../core/presenters/rechnungen.ts';
import { _, fmt } from '../i18n.ts';
import Template from './mailverlauf-group.blp';
import { plainActionRow } from './plain-rows.ts';
import { GroupRows, markup } from './util.ts';

type Attempt = ReturnType<typeof loadInvoiceMailHistory>[number];

function attemptsOf(entityId: string, invoice: OutgoingInvoiceSummary): Attempt[] {
    const attempts = loadInvoiceMailHistory(entityId, invoice.id);
    if (attempts.length) return attempts;
    // Sent before there was a history: only the schedule that wrote the invoice remembers it.
    const sent = withLegacySent(new Map(), loadRecurringInvoices(), entityId, [invoice]).get(invoice.id);
    return sent ? [sent] : [];
}

function attemptRow({ at, result, to, subject, error }: Attempt): Adw.ActionRow {
    const sent = result === 'sent';
    const recipients = fmt(_('to {recipients}'), { recipients: to.join(', ') });
    return plainActionRow({
        title: `${deDateTime(at)} · ${sent ? _('sent') : _('failed')}`,
        subtitle: sent ? [recipients, subject].filter(Boolean).join(' · ') : (error ?? _('Error')),
    });
}

export class BhMailverlaufGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass({ GTypeName: 'BhMailverlaufGroup', Template }, this);
    }

    private readonly rows = new GroupRows(this);

    /** `incomplete` says why the back-end's own sending is not listed here. */
    load(entityId: string, invoice: OutgoingInvoiceSummary, incomplete: string | undefined): void {
        let attempts: Attempt[];
        try {
            attempts = attemptsOf(entityId, invoice);
        } catch {
            this.set_visible(false); // the history never stands in the way of the invoice
            return;
        }
        this.set_visible(true);
        this.set_description(markup(incomplete ?? (attempts.length ? '' : _('Not sent by email yet.'))));
        this.rows.clear();
        for (const attempt of attempts) this.rows.add(attemptRow(attempt));
    }
}
