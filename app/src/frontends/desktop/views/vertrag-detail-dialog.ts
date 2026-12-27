/**
 * <BhVertragDetailDialog> — one contract (ADR 0004) with everything derived from it: what it costs
 * per month, when notice must be given at the latest, what the account data says about its debits
 * (missing / returned / changed), which bookings are candidates, and which documents belong to it.
 *
 * Nothing is computed here: the figures come from the core, the wording from
 * `vertrag-labels.ts`, and every write (link a booking, reject it, attach a document, archive) goes
 * through the actions layer and is followed by a fresh read — so the dialog never shows a state the
 * ledger does not hold.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { CONTRACT_DOCUMENT_ROLES, type ContractDocumentRole } from '@steuererklaerung/store/model';

import { runAction } from '../../../core/commands/catalog/run.ts';
import type { ContractCandidate } from '../../../core/contracts/contracts.ts';
import { deDate, eur } from '../../../core/lib/format.ts';
import { type ContractDetailView, deadlineUrgency } from '../../../core/contracts/contract-list.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';
import { currentOperator } from '../operator.ts';
import { _, _n, fmt } from '../i18n.ts';
import { reads } from '../read/index.ts';
import { showToast } from '../toast.ts';
import { phoneSizeDialog } from '../widgets/responsive.ts';
import { confirmDialog, errorDialog } from './dialogs.ts';
import './fact-row.ts';
import type { BhFactRow } from './fact-row.ts';
import { BhTextRow } from './text-row.ts';
import { GroupRows, LoadToken } from './util.ts';
import { BhVertragBefundRow } from './vertrag-befund-row.ts';
import Template from './vertrag-detail-dialog.blp?template';
import { BhVertragDokumentRow } from './vertrag-dokument-row.ts';
import { BhVertragKandidatRow, type KandidatDecision } from './vertrag-kandidat-row.ts';
import {
    CYCLE_LABEL,
    deadlineText,
    DOCUMENT_ROLE_LABEL,
    NOTICE_UNIT_LABEL,
    PAYMENT_METHOD_LABEL,
    STATUS_CSS,
    STATUS_LABEL,
    URGENCY_CSS,
} from './vertrag-labels.ts';
import { BhVertragVorschlagDialog } from './vertrag-vorschlag-dialog.ts';

type Contract = ContractDetailView['detail']['contract'];

export interface VertragDetailHooks {
    onEdit: () => void;
    onChanged: () => void;
}

function termText(c: Contract): string {
    return [
        c.initialTermMonths != null
            ? fmt(_n('{n} month initial term', '{n} months initial term', c.initialTermMonths), {
                  n: c.initialTermMonths,
              })
            : null,
        c.renewalMonths != null
            ? fmt(_n('renews by {n} month', 'renews by {n} months', c.renewalMonths), { n: c.renewalMonths })
            : c.autoRenewal
              ? _('runs indefinitely')
              : null,
        c.autoRenewal ? null : _('does not renew automatically'),
    ]
        .filter(Boolean)
        .join(' · ');
}

const decidedText = (decision: KandidatDecision): string => {
    if (decision === 'linked') return _('Booking linked');
    return decision === 'rejected' ? _('Booking left out') : _('Link removed');
};

export class BhVertragDetailDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhVertragDetailDialog',
                Template,
                InternalChildren: [
                    'overview',
                    'status',
                    'cost',
                    'monthly',
                    'provider',
                    'number',
                    'category',
                    'paid_from',
                    'payment_method',
                    'note',
                    'deadline',
                    'days_left',
                    'start',
                    'term',
                    'notice',
                    'ends',
                    'findings',
                    'nothing_found',
                    'bookings',
                    'no_bookings',
                    'rejected',
                    'documents',
                    'role',
                    'reference',
                ],
            },
            this,
        );
    }

    declare private _overview: Adw.PreferencesGroup;
    declare private _status: Gtk.Label;
    declare private _cost: Adw.ActionRow;
    declare private _monthly: Gtk.Label;
    declare private _provider: BhFactRow;
    declare private _number: BhFactRow;
    declare private _category: BhFactRow;
    declare private _paid_from: BhFactRow;
    declare private _payment_method: BhFactRow;
    declare private _note: BhFactRow;
    declare private _deadline: Adw.ActionRow;
    declare private _days_left: Gtk.Label;
    declare private _start: BhFactRow;
    declare private _term: BhFactRow;
    declare private _notice: BhFactRow;
    declare private _ends: BhFactRow;
    declare private _findings: Adw.PreferencesGroup;
    declare private _nothing_found: Adw.ActionRow;
    declare private _bookings: Adw.PreferencesGroup;
    declare private _no_bookings: Adw.ActionRow;
    declare private _rejected: Adw.ActionRow;
    declare private _documents: Adw.PreferencesGroup;
    declare private _role: Adw.ComboRow;
    declare private _reference: Adw.EntryRow;

    private readonly token = new LoadToken();
    private readonly accounts: GroupRows;
    private readonly findings: GroupRows;
    private readonly bookings: GroupRows;
    private readonly documents: GroupRows;
    private entity!: AppEntity;
    private contractId = '';
    private hooks: VertragDetailHooks = { onEdit: () => {}, onChanged: () => {} };

    constructor() {
        super();
        this.accounts = new GroupRows(this._overview);
        this.findings = new GroupRows(this._findings);
        this.bookings = new GroupRows(this._bookings, [this._rejected]);
        this.documents = new GroupRows(this._documents, [this._role, this._reference]);
        this._role.set_model(Gtk.StringList.new(CONTRACT_DOCUMENT_ROLES.map((r) => DOCUMENT_ROLE_LABEL[r])));
        this._role.set_selected(CONTRACT_DOCUMENT_ROLES.indexOf('contract'));
    }

    openOver(parent: Gtk.Widget, entity: AppEntity, contractId: string, hooks: VertragDetailHooks): void {
        this.entity = entity;
        this.contractId = contractId;
        this.hooks = hooks;
        phoneSizeDialog(this, 720, parent);
        void this.refresh(parent);
    }

    /** Read the contract, first and after every write, so that nothing shown is stale. */
    private async refresh(from: Gtk.Widget = this): Promise<void> {
        const token = this.token.next();
        try {
            const view = await reads.contract(this.contractId);
            if (token !== this.token.current) return;
            if (!view) return from === this ? void this.close() : undefined;
            this.showContract(view);
            if (from !== this) this.present(from);
        } catch (err) {
            if (token === this.token.current) void errorDialog(from, _('Contract could not be loaded'), errorText(err));
        }
    }

    private showContract(view: ContractDetailView): void {
        const { contract, transactions, documents } = view.detail;
        this.set_title(contract.name);
        this.showCosts(contract);
        this.showTerm(contract);

        // More than one paying account means the direct debit moved — worth saying, because the
        // weaker match keys only apply to the contract's own account.
        const accounts = view.match?.accounts ?? [];
        this.accounts.fill(
            (accounts.length > 1 ? accounts : []).map(
                (a) =>
                    new BhTextRow(
                        a.accountKey,
                        fmt(_('{n} payments · {first} to {last}'), {
                            n: a.payments,
                            first: deDate(a.first),
                            last: deDate(a.last),
                        }),
                    ),
            ),
        );

        const findings = view.match?.findings ?? [];
        this._findings.set_description(
            view.match?.asOf
                ? fmt(_('Bookings up to {date}.'), { date: deDate(view.match.asOf) })
                : _('No bookings imported for this entity yet.'),
        );
        this.findings.fill(findings.map((f) => new BhVertragBefundRow(f)));
        this._nothing_found.set_visible(findings.length === 0);

        const candidates = view.match?.candidates ?? [];
        this.bookings.fill(candidates.map((c) => new BhVertragKandidatRow(c, (d) => void this.decide(c, d))));
        this._no_bookings.set_visible(candidates.length === 0);
        const rejected = transactions.filter((t) => t.status === 'rejected').length;
        this._rejected.set_visible(rejected > 0);
        this._rejected.set_title(
            fmt(_n('{n} booking marked as not belonging', '{n} bookings marked as not belonging', rejected), {
                n: rejected,
            }),
        );

        this.documents.fill(
            documents.map(
                (doc) =>
                    new BhVertragDokumentRow(doc, {
                        read: () => this.readFromDocument(doc.documentRef),
                        detach: () => void this.linkDocument(doc.documentRef, null),
                    }),
            ),
        );
    }

    private showCosts(c: Contract): void {
        this._status.set_label(STATUS_LABEL[c.status]);
        this._status.set_css_classes(['caption', STATUS_CSS[c.status]]);
        this._cost.set_subtitle(
            c.cycle
                ? fmt(_('{amount} {cycle}'), { amount: eur(c.amount ?? 0), cycle: CYCLE_LABEL[c.cycle] })
                : _('no amount recorded'),
        );
        this._monthly.set_visible(c.monthlyAmount != null);
        this._monthly.set_label(fmt(_('{amount} / month'), { amount: eur(c.monthlyAmount ?? 0) }));
        this._provider.value = c.counterparty;
        this._number.value = c.contractNumber;
        this._category.value = c.category;
        this._paid_from.value = c.accountKey;
        this._payment_method.value = c.paymentMethod ? PAYMENT_METHOD_LABEL[c.paymentMethod] : null;
        this._note.value = c.notes;
    }

    private showTerm(c: Contract): void {
        const { deadline } = c;
        this._deadline.set_subtitle(deadlineText(deadline));
        this._days_left.set_visible(deadline.kind === 'fixed');
        if (deadline.kind === 'fixed') {
            const n = deadline.daysLeft;
            this._days_left.set_label(fmt(_n('{n} day left', '{n} days left', n), { n }));
            this._days_left.set_css_classes(['caption', URGENCY_CSS[deadlineUrgency(deadline)]]);
        }
        this._start.value = c.startDate ? deDate(c.startDate) : null;
        this._term.value = termText(c);
        this._notice.value =
            c.noticeValue != null && c.noticeUnit
                ? fmt(_('{value} {unit}'), { value: c.noticeValue, unit: NOTICE_UNIT_LABEL[c.noticeUnit] })
                : null;
        this._ends.value = c.endDate ? deDate(c.endDate) : null;
    }

    /** Write, say so and show what the ledger then holds. */
    private async write(run: () => Promise<unknown>, done: string, failed: string): Promise<boolean> {
        try {
            await run();
            showToast(done);
            this.hooks.onChanged();
            return true;
        } catch (err) {
            await errorDialog(this, failed, errorText(err));
            return false;
        }
    }

    private async decide(cand: ContractCandidate, status: KandidatDecision): Promise<void> {
        const input = {
            contractId: this.contractId,
            transactionId: cand.txId,
            status,
            decidedBy: currentOperator(),
        };
        const run = () => runAction('decide_contract_transaction', input, { origin: 'desktop' });
        if (await this.write(run, decidedText(status), _('Could not change the booking'))) void this.refresh();
    }

    /**
     * Read the contract data off one of its documents. The proposal dialog decides nothing; what
     * comes back are the fields the person ticked, saved through the same action as the edit form.
     */
    private readFromDocument(ref: string): void {
        new BhVertragVorschlagDialog().openOver(this, {
            entity: this.entity,
            documentRef: ref,
            contractId: this.contractId,
            onApply: (input) => {
                const run = () => runAction('save_contract', input as never, { origin: 'desktop' });
                void this.write(run, _('Contract updated from the document'), _('Could not save')).then((ok) => {
                    if (ok) void this.refresh();
                });
            },
        });
    }

    private async linkDocument(documentRef: string, role: ContractDocumentRole | null): Promise<boolean> {
        const input = { contractId: this.contractId, documentRef, role };
        const done = role ? _('Document attached') : _('Document detached');
        const run = () => runAction('link_contract_document', input, { origin: 'desktop' });
        const ok = await this.write(run, done, _('Could not change the documents'));
        if (ok) void this.refresh();
        return ok;
    }

    private async archive(): Promise<void> {
        const ok = await confirmDialog(this, {
            heading: _('Archive contract?'),
            body: _(
                'It leaves the list but stays readable under the “Archived” filter, with its bookings and documents.',
            ),
            confirmLabel: _('Archive'),
            destructive: true,
        });
        if (!ok) return;
        const run = () => runAction('archive_contract', { id: this.contractId }, { origin: 'desktop' });
        if (await this.write(run, _('Contract archived'), _('Could not archive'))) this.close();
    }

    private _onEdit(): void {
        this.close();
        this.hooks.onEdit();
    }

    private _onArchive(): void {
        void this.archive();
    }

    private _onAttach(): void {
        const ref = this._reference.get_text()?.trim() ?? '';
        if (!ref) return;
        const role = CONTRACT_DOCUMENT_ROLES[this._role.get_selected()] ?? 'contract';
        void this.linkDocument(ref, role).then((ok) => {
            if (!ok) return;
            // Emptied with the button switched off, or it would offer to apply the empty text.
            this._reference.set_show_apply_button(false);
            this._reference.set_text('');
            this._reference.set_show_apply_button(true);
        });
    }
}
