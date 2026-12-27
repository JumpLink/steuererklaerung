/**
 * <BhDoppelzahlungBox> — payments of an invoice that may be too many, and refunds the customer still waits for.
 *
 * It stays hidden while there is neither. The core decides what is suspicious and refuses a decision that does
 * not fit; its words are shown as they are.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { verdachtTitel, zahlungZeile } from '../../../core/invoices/doppelzahlung-text.ts';
import { deDate, eur } from '../../../core/lib/format.ts';
import type {
    DoppelzahlungEntscheidung,
    DoppelzahlungVerdachtDetail,
    OffeneRueckzahlung,
} from '../../../core/presenters/rechnungen.ts';
import { decideDuplicatePayment } from '../data/duplicate-payments.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { reads } from '../read/index.ts';
import { showToast } from '../toast.ts';
import { BhAuswahlDialog } from './auswahl-dialog.ts';
import { errorDialog } from './dialogs.ts';
import Template from './doppelzahlung-box.blp?template';
import { BhRueckzahlungExternDialog } from './rueckzahlung-extern-dialog.ts';
import { BhRueckzahlungRow } from './rueckzahlung-row.ts';
import { GroupRows, LoadToken, markup } from './util.ts';
import { BhZahlungKlaerenRow } from './zahlung-klaeren-row.ts';

const shortOf = (parts: readonly (string | null | undefined | false)[]): string => parts.filter(Boolean).join(' · ');

export class BhDoppelzahlungBox extends Adw.Bin {
    static {
        GObject.registerClass(
            { GTypeName: 'BhDoppelzahlungBox', Template, InternalChildren: ['suspicions', 'refunds'] },
            this,
        );
    }

    declare private _suspicions: Gtk.Box;
    declare private _refunds: Adw.PreferencesGroup;

    private readonly refundRows: GroupRows;
    private readonly token = new LoadToken();
    private entityId = '';
    private invoiceId = '';
    private narrowSource: Gtk.Widget = this;
    private onDecided: () => void = () => {};

    constructor() {
        super();
        this.refundRows = new GroupRows(this._refunds);
    }

    load(entityId: string, invoiceId: string, narrowSource: Gtk.Widget, onDecided: () => void): void {
        this.entityId = entityId;
        this.invoiceId = invoiceId;
        this.narrowSource = narrowSource;
        this.onDecided = onDecided;
        void this.refresh();
    }

    private async refresh(): Promise<void> {
        const token = this.token.next();
        try {
            const { verdacht, rueckzahlungOffen } = await reads.invoiceDoppelzahlung(this.entityId, this.invoiceId);
            if (token !== this.token.current) return;
            this.showSuspicions(verdacht);
            this.refundRows.clear();
            for (const refund of rueckzahlungOffen) this.refundRows.add(this.refundRow(refund));
            this._refunds.set_visible(rueckzahlungOffen.length > 0);
            this.set_visible(verdacht.length + rueckzahlungOffen.length > 0);
        } catch {
            // A hint never stands in the way of the invoice.
        }
    }

    private showSuspicions(suspicions: readonly DoppelzahlungVerdachtDetail[]): void {
        for (let old = this._suspicions.get_first_child(); old; old = this._suspicions.get_first_child())
            this._suspicions.remove(old);
        for (const suspicion of suspicions) {
            const group = new Adw.PreferencesGroup({ title: markup(verdachtTitel(suspicion)) });
            for (const tx of suspicion.txs)
                group.add(
                    new BhZahlungKlaerenRow(zahlungZeile(tx), {
                        double: () =>
                            void this.decide(tx.id, { art: 'ist_doppelzahlung' }, _('Recorded as double payment')),
                        other: () => void this.pickOtherInvoice(tx.id),
                        fine: () => void this.decide(tx.id, { art: 'in_ordnung' }, _('Recorded as fine')),
                    }),
                );
            this._suspicions.append(group);
        }
        this._suspicions.set_visible(suspicions.length > 0);
    }

    private refundRow(refund: OffeneRueckzahlung): BhRueckzahlungRow {
        const { bookingDate, amount } = refund;
        const words =
            bookingDate != null && amount != null
                ? zahlungZeile({ bookingDate, amount })
                : { title: refund.bezeichnung, sub: '' };
        return new BhRueckzahlungRow(words, {
            link: () => void this.pickRefund(refund),
            elsewhere: () => void this.askElsewhere(refund.txId),
        });
    }

    private async pickOtherInvoice(txId: string): Promise<void> {
        try {
            const items = await reads.openInvoices(this.entityId, this.invoiceId);
            new BhAuswahlDialog().openOver(
                this,
                {
                    title: _('Belongs to which invoice?'),
                    empty: _('No other open invoice.'),
                    items,
                    words: ({ number, customerName, issueDate, total }) => ({
                        title: shortOf([number && fmt(_('No. {number}'), { number }), customerName]),
                        subtitle: shortOf([issueDate && deDate(issueDate), total != null && eur(total)]),
                    }),
                    pick: ({ id }) => {
                        const decision = { art: 'andere_rechnung', rechnungId: id } as const;
                        void this.decide(txId, decision, _('Assigned to the other invoice'));
                    },
                },
                this.narrowSource,
            );
        } catch (err) {
            await errorDialog(this, _('Could not load invoices'), errorText(err));
        }
    }

    private async pickRefund({ txId, amount }: OffeneRueckzahlung): Promise<void> {
        try {
            const items = await reads.refundCandidates(this.entityId, amount ?? 0);
            new BhAuswahlDialog().openOver(
                this,
                {
                    title: _('Which transfer was the refund?'),
                    empty: _(
                        'No debit found. If the refund was paid outside the accounts, choose “Refunded elsewhere”.',
                    ),
                    items,
                    words: (debit) => {
                        const { title, sub } = zahlungZeile(debit);
                        return { title, subtitle: sub || debit.accountKey };
                    },
                    pick: ({ id }) =>
                        void this.decide(txId, { art: 'rueckzahlung', refundTxId: id }, _('Refund linked')),
                },
                this.narrowSource,
            );
        } catch (err) {
            await errorDialog(this, _('Could not load debits'), errorText(err));
        }
    }

    private async askElsewhere(txId: string): Promise<void> {
        const datum = await new BhRueckzahlungExternDialog().ask(this);
        if (datum != null) await this.decide(txId, { art: 'rueckzahlung_extern', datum }, _('Refund recorded'));
    }

    private async decide(txId: string, decision: DoppelzahlungEntscheidung, done: string): Promise<void> {
        try {
            await decideDuplicatePayment(this.entityId, txId, decision);
            showToast(done);
            await this.refresh();
            this.onDecided();
        } catch (err) {
            await errorDialog(this, _('Decision not saved'), errorText(err));
        }
    }
}
