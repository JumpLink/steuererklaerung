/**
 * <BhTxDetailDialog> — the transaction detail sheet, opened from a row click in the Buchungen view.
 * The native counterpart of the web <bh-tx-detail>: ALL available info for one booking, grouped —
 * Überblick, EÜR-Klassifizierung, the linked Paperless receipt, PayPal/Umbuchung links, and the raw
 * bank fields, in an Adw.Dialog of Adw.PreferencesGroups (a value is skipped when empty).
 *
 * It used to be READ-ONLY, and said so — which made the Buchungen list, the view a person actually
 * scrolls when they think "that one is booked wrong", a dead end. Reclassifying was reachable only
 * from a figure in the EÜR, through the Herleitung drill-down. Now the classification group carries
 * an Umbuchen button — and „Aufteilen" (Idee 13) for a booking that belongs to several categories.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';
import Gio from '@girs/gio-2.0';

import type { EnrichedTxRow } from '../../../core/presenters/buchungen.ts';
import { deDate, eur } from '../../../core/lib/format.ts';
import { markup } from './util.ts';
import type { AppEntity } from '../entities.ts';
import { showToast } from '../toast.ts';
import { phoneRowActions, phoneSizeDialog } from '../widgets/responsive.ts';
import { BhUmbuchenDialog } from './umbuchen-dialog.ts';
import { removeDecision } from '../data/decisions.ts';
import { appSession } from '../data/session.ts';
import { herkunftText, istAufteilung, istErstattung, wasGiltDanach } from '../../../core/elster/zu-pruefen.ts';
import { BhAufteilenDialog, aufteilungAufheben } from './aufteilen-dialog.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { BhAmountRow } from './amount-row.ts';
import './erstattung-group.ts';
import type { BhErstattungGroup } from './erstattung-group.ts';
import './fact-row.ts';
import type { BhFactRow } from './fact-row.ts';
import { errorDialog } from './dialogs.ts';
import { type BuchungProjektAnsicht } from '../../../core/presenters/projekt.ts';
import { BhProjektZuordnenDialog, type ProjektOption } from './projekt-zuordnen-dialog.ts';
import { _, _p, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import Template from './tx-detail-dialog.blp?template';
import { BhTextRow } from './text-row.ts';

/** ClassSource → German label (mirrors the web view-helpers SOURCE_LABEL). */
const SOURCE_LABEL: Record<string, string> = {
    document: _('Receipt'),
    rule: _('Rule'),
    manual: _('manual'),
    unclassified: _('unclassified'),
    transfer: _('Transfer'),
};
const KIND_LABEL: Record<string, string> = {
    income: _p('transaction kind', 'Income'),
    expense: _('Expense'),
    neutral: 'neutral',
};

/** What the sheet needs to change the booking; without it the sheet only shows. */
export interface TxEdit {
    entity: AppEntity;
    year: number;
    onChanged: () => void;
    /** The entity's projects and this booking's assignment (business entities). */
    projekt?: { projekte: ProjektOption[]; ansicht: BuchungProjektAnsicht | null };
}

export class BhTxDetailDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhTxDetailDialog',
                Template,
                InternalChildren: [
                    'overview',
                    'amount',
                    'refund',
                    'class_group',
                    'class_actions',
                    'split',
                    'reclassify',
                    'undo',
                    'undo_button',
                    'project_group',
                    'no_project',
                    'take_back',
                    'take_back_button',
                    'receipt_group',
                    'open_receipt',
                    'receipt_id',
                    'links_group',
                    'value_date',
                    'purpose',
                    'category',
                    'source',
                    'rule',
                    'form_line',
                    'kind',
                    'net',
                    'vat',
                    'gross',
                    'receipt_number',
                    'receipt_title',
                    'receipt_net',
                    'receipt_gross',
                    'receipt_vat',
                    'paypal_merchant',
                    'paypal_item',
                    'transfer',
                    'account',
                    'account_key',
                    'own_iban',
                    'counterparty_iban',
                    'currency',
                    'reference',
                    'booking_type',
                    'import_source',
                    'transaction_id',
                ],
            },
            this,
        );
    }

    declare private _overview: Adw.PreferencesGroup;
    declare private _amount: Gtk.Label;
    declare private _refund: BhErstattungGroup;
    declare private _class_group: Adw.PreferencesGroup;
    declare private _class_actions: Adw.WrapBox;
    declare private _split: Gtk.Button;
    declare private _reclassify: Gtk.Button;
    declare private _undo: Adw.ActionRow;
    declare private _undo_button: Gtk.Button;
    declare private _project_group: Adw.PreferencesGroup;
    declare private _no_project: Adw.ActionRow;
    declare private _take_back: Adw.ActionRow;
    declare private _take_back_button: Gtk.Button;
    declare private _receipt_group: Adw.PreferencesGroup;
    declare private _open_receipt: Adw.ActionRow;
    declare private _receipt_id: Adw.ActionRow;
    declare private _links_group: Adw.PreferencesGroup;
    declare private _value_date: BhFactRow;
    declare private _purpose: BhFactRow;
    declare private _category: BhFactRow;
    declare private _source: BhFactRow;
    declare private _rule: BhFactRow;
    declare private _form_line: BhFactRow;
    declare private _kind: BhFactRow;
    declare private _net: BhFactRow;
    declare private _vat: BhFactRow;
    declare private _gross: BhFactRow;
    declare private _receipt_number: BhFactRow;
    declare private _receipt_title: BhFactRow;
    declare private _receipt_net: BhFactRow;
    declare private _receipt_gross: BhFactRow;
    declare private _receipt_vat: BhFactRow;
    declare private _paypal_merchant: BhFactRow;
    declare private _paypal_item: BhFactRow;
    declare private _transfer: BhFactRow;
    declare private _account: BhFactRow;
    declare private _account_key: BhFactRow;
    declare private _own_iban: BhFactRow;
    declare private _counterparty_iban: BhFactRow;
    declare private _currency: BhFactRow;
    declare private _reference: BhFactRow;
    declare private _booking_type: BhFactRow;
    declare private _import_source: BhFactRow;
    declare private _transaction_id: BhFactRow;

    private booking!: EnrichedTxRow;
    private opener!: Gtk.Widget;
    private edit: TxEdit | null = null;
    private receiptUri: string | null = null;

    /** Present the detail for one booking. `paperlessBase` (if set) enables the "open document" link. */
    openOver(parent: Gtk.Widget, row: EnrichedTxRow, paperlessBase?: string | null, edit?: TxEdit): void {
        this.opener = parent;
        this.booking = row;
        this.edit = edit ?? null;
        this.fillOverview(row);
        this.fillClass(row);
        this.fillProject(row);
        this.fillReceipt(row, paperlessBase);
        this.fillLinks(row);
        this.fillBank(row);
        // An incoming payment may refund an earlier debit — asked right under the booking, because the
        // answer decides the classification below. Hidden while there is no candidate.
        if (edit && row.category && row.amount > 0 && !istErstattung(row))
            this._refund.ask(this, edit.entity, edit.year, row.id, () => this.closeChanged());
        this.present(parent);
        phoneSizeDialog(this, 680, parent);
    }

    /** What the EÜR sums is different now: close and let the caller reload. */
    private closeChanged(): void {
        this.close();
        this.edit?.onChanged();
    }

    /** Who or what the booking is, for a button that many bookings have. */
    private get subject(): string {
        return this.booking.counterparty?.trim() || this.booking.purpose?.trim() || this.booking.id;
    }

    private fillOverview(r: EnrichedTxRow): void {
        this._overview.set_title(markup(r.counterparty?.trim() || '—'));
        this._overview.set_description(
            markup([deDate(r.bookingDate), r.account?.trim()].filter(Boolean).join('  ·  ')),
        );
        this._amount.set_label(eur(r.amount));
        if (r.amount !== 0) this._amount.add_css_class(r.amount < 0 ? 'error' : 'success');
        this._value_date.value = r.raw?.valueDate ? deDate(r.raw.valueDate) : null;
        this._purpose.value = r.purpose;
    }

    /** The EÜR classification only applies to a business entity; a raw privat row has no category. */
    private fillClass(r: EnrichedTxRow): void {
        this._class_group.set_visible(Boolean(r.category));
        if (!r.category) return;
        const geteilt = istAufteilung(r);
        if (geteilt) this._split.set_label(_('Change split'));
        this._reclassify.set_visible(!geteilt);
        this._class_actions.set_visible(this.edit != null);
        if (this.edit) phoneRowActions(this._class_actions, () => {}, this.opener);

        this._category.value = r.category;
        this._source.value = r.matchedRule || r.source !== 'rule' ? herkunftText(r) : SOURCE_LABEL[r.source];
        this._rule.value = r.matchedRule ? null : r.rule;
        this._form_line.value = r.kz ? `Kz ${r.kz}` : null;
        this._kind.value = KIND_LABEL[r.kind] ?? r.kind;
        this._net.value = eur(r.net);
        this._vat.value = eur(r.vat);
        this._gross.value = eur(r.gross);
        this.fillUndo(r);
        if (r.aufteilung?.length) this.fillParts(r.aufteilung);
    }

    /** The parts of a split booking, each with what it books (Idee 13), in front of the undo row. */
    private fillParts(teile: NonNullable<EnrichedTxRow['aufteilung']>): void {
        const after = [this._undo, this._form_line, this._kind, this._net, this._vat, this._gross];
        for (const row of after) this._class_group.remove(row);
        for (const p of teile) {
            const title = p.rest ? fmt(_('Part {n} · remainder'), { n: p.nr }) : fmt(_('Part {n}'), { n: p.nr });
            const subtitle = `${p.category} · ${Math.round(p.vatRate * 100)} %${p.betrieblich ? '' : ` · ${_('private, no input VAT')}`}`;
            this._class_group.add(new BhAmountRow().fill({ title, subtitle }, eur(p.betrag)));
        }
        for (const row of after) this._class_group.add(row);
    }

    /**
     * „Umbuchung zurücknehmen" right at the booking, with the sentence what applies afterwards — only
     * when there is a manual decision to take back.
     */
    private fillUndo(r: EnrichedTxRow): void {
        const danach = this.edit ? wasGiltDanach(r) : null;
        this._undo.set_visible(Boolean(danach));
        if (!danach) return;
        this._undo.set_subtitle(danach);
        if (istAufteilung(r)) {
            this._undo.set_title(_('Remove split'));
            this._undo_button.set_label(_p('split', 'Remove'));
            return;
        }
        // A linked Erstattung is undone by lifting the link; the sentence says what applies then.
        const erstattung = istErstattung(r);
        const title = erstattung ? _p('refund', 'Unlink') : _('Take back transfer');
        this._undo.set_title(title);
        this._undo_button.set_label(erstattung ? _p('button', 'Unlink') : _('Take back'));
        this._undo_button.set_tooltip_text(`${title}: ${this.subject}`);
    }

    /**
     * The booking's project (Idee 14): the project and where the assignment comes from, a button to set
     * it, and „Zuordnung zurücknehmen“ with the sentence what applies afterwards when the person decided.
     */
    private fillProject(r: EnrichedTxRow): void {
        const projekt = this.edit?.projekt;
        if (!projekt || !r.category || r.amount >= 0) return;
        this._project_group.set_visible(true);
        const a = projekt.ansicht;
        this._no_project.set_visible(!a?.projekte.length);
        this._no_project.set_subtitle(a?.ausgenommen ? _('manual: no project') : _('No assignment and no rule'));
        this._project_group.remove(this._take_back);
        for (const p of a?.projekte ?? []) {
            const teil = r.aufteilung && p.teilNr > 0 ? `${fmt(_('Part {n}'), { n: p.teilNr })} · ` : '';
            this._project_group.add(new BhTextRow(p.projektName, `${teil}${p.herkunft}`));
        }
        this._project_group.add(this._take_back);
        this._take_back.set_visible(Boolean(a?.hatEntscheidung && a.danach));
        this._take_back.set_subtitle(a?.danach ?? '');
        this._take_back_button.set_tooltip_text(fmt(_('Take back assignment: {what}'), { what: this.subject }));
    }

    private fillReceipt(r: EnrichedTxRow, base?: string | null): void {
        const { receipt } = r;
        if (!receipt) return;
        const money = (value: number | null | undefined) => (value != null ? eur(value) : null);
        this._receipt_group.set_visible(true);
        this._receipt_number.value = receipt.invoiceNumber;
        this._receipt_title.value = receipt.title;
        this._receipt_net.value = money(receipt.net);
        this._receipt_gross.value = money(receipt.gross);
        this._receipt_vat.value = money(receipt.vat);
        // The document opens in Paperless when the base URL is known.
        this.receiptUri = base ? `${base.replace(/\/+$/, '')}/documents/${receipt.docId}` : null;
        this._open_receipt.set_visible(Boolean(base));
        this._open_receipt.set_subtitle(fmt(_('Document #{id}'), { id: receipt.docId }));
        this._receipt_id.set_visible(!base);
        this._receipt_id.set_subtitle(`#${receipt.docId}`);
    }

    private fillLinks({ paypal, transfer }: EnrichedTxRow): void {
        this._paypal_merchant.value = paypal?.merchant;
        this._paypal_item.value = paypal?.item;
        this._transfer.value = transfer
            ? fmt(transfer.direction === 'out' ? _('to {partner}') : _('from {partner}'), { partner: transfer.partner })
            : null;
        this._links_group.set_visible(Boolean(paypal?.merchant || paypal?.item || transfer));
    }

    private fillBank(r: EnrichedTxRow): void {
        this._account.value = r.account;
        this._account_key.value = r.accountKey;
        this._own_iban.value = r.raw?.iban;
        this._counterparty_iban.value = r.raw?.counterpartyIban;
        this._currency.value = r.raw?.currency;
        this._reference.value = r.raw?.reference;
        this._booking_type.value = r.raw?.type;
        this._import_source.value = r.raw?.source;
        this._transaction_id.value = r.id;
    }

    private _onOpenReceipt(): void {
        if (this.receiptUri) Gio.AppInfo.launch_default_for_uri(this.receiptUri, null);
    }

    private _onSplit(): void {
        const { edit, booking: row } = this;
        if (!edit) return;
        new BhAufteilenDialog(edit.entity, edit.year, row.id, () => this.closeChanged(), this.opener).present(this);
    }

    private _onReclassify(): void {
        const { edit, booking: row } = this;
        if (!edit) return;
        new BhUmbuchenDialog(
            edit.entity,
            edit.year,
            {
                transactionId: row.id,
                category: row.category,
                source: row.source,
                counterparty: row.counterparty,
                purpose: row.purpose,
                note: row.note,
                danach: wasGiltDanach(row) ?? undefined,
            },
            (message, changed) => {
                showToast(message);
                if (changed) this.closeChanged();
            },
            this.opener,
        ).present(this);
    }

    private _onAssignProject(): void {
        const { edit, booking: row } = this;
        if (!edit?.projekt) return;
        new BhProjektZuordnenDialog(
            edit.entity,
            edit.year,
            [row.id],
            edit.projekt.projekte,
            true,
            (message) => {
                showToast(message);
                this.closeChanged();
            },
            this.opener,
        ).present(this);
    }

    private async _onTakeBackProject(): Promise<void> {
        const { edit, booking: row } = this;
        if (!edit) return;
        try {
            const taken = (await runAction(
                'unassign_project',
                { entityId: edit.entity.id, year: edit.year, transactionIds: [row.id] },
                { origin: 'desktop', context: { extra: { session: appSession() } } },
            )) as { zurueckgenommen?: Array<{ danach: string }> };
            showToast(taken.zurueckgenommen?.[0]?.danach ?? _('Assignment taken back'));
            this.closeChanged();
        } catch (err) {
            void errorDialog(this, _('Could not take back'), errorText(err));
        }
    }

    private async _onUndo(): Promise<void> {
        const { edit, booking: row } = this;
        if (!edit) return;
        if (istAufteilung(row)) {
            const danach = wasGiltDanach(row);
            await aufteilungAufheben(this, edit.entity, edit.year, row.id, danach, () => this.closeChanged());
            return;
        }
        const erstattung = istErstattung(row);
        try {
            if (erstattung)
                await runAction(
                    'resolve_refund',
                    { entityId: edit.entity.id, transactionId: row.id },
                    { origin: 'desktop', context: { extra: { session: appSession() } } },
                );
            else await removeDecision(edit.entity, row.id);
            appSession().invalidate(edit.entity.id, edit.year);
            showToast(erstattung ? _('Unlinked') : _('Transfer taken back'));
            this.closeChanged();
        } catch (err) {
            void errorDialog(this, _('Could not take back'), errorText(err));
        }
    }
}
