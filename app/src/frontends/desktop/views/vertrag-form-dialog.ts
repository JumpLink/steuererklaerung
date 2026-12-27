/**
 * <BhVertragFormDialog> — create / edit a contract (ADR 0004).
 *
 * An Adw.PreferencesDialog with every writable field of the contract record, in the order someone
 * fills them: what the contract IS, what it COSTS, how long it RUNS, and — last, because it is
 * machinery rather than contract content — what identifies its debits on a bank statement.
 *
 * No rules of its own: the empty-vs-unparseable distinction is the only thing decided here (an empty
 * field CLEARS the value, an unreadable one is refused), and the save goes through
 * `saveContractRecord`, so the same validation as the CLI and the MCP tool applies.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import {
    CONTRACT_CYCLES,
    CONTRACT_PAYMENT_METHODS,
    CONTRACT_STATUSES,
    type ContractInput,
    NOTICE_UNITS,
} from '@steuererklaerung/store/model';

import { parseGermanInput } from '../../../core/lib/parsing.ts';
import type { ContractSummary } from '../../../core/contracts/contract-list.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { appStateIfRead } from '../data/app-state.ts';
import type { AppEntity } from '../entities.ts';
import { _, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import { showToast } from '../toast.ts';
import { errorDialog } from './dialogs.ts';
import Template from './vertrag-form-dialog.blp?template';
import { CYCLE_LABEL, NOTICE_UNIT_LABEL, PAYMENT_METHOD_LABEL, STATUS_LABEL } from './vertrag-labels.ts';
import { BhVertragVorschlagDialog } from './vertrag-vorschlag-dialog.ts';

/** `undefined` = the field could not be read; `null` = it was left empty, which clears the value. */
type Parsed<T> = T | null | undefined;

export class BhVertragFormDialog extends Adw.PreferencesDialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhVertragFormDialog',
                Template,
                InternalChildren: [
                    'extract_group',
                    'extract_ref',
                    'name_row',
                    'counterparty',
                    'contract_number',
                    'category',
                    'status',
                    'notes',
                    'amount',
                    'cycle',
                    'tolerance',
                    'account',
                    'payment_method',
                    'start_date',
                    'initial_term',
                    'auto_renewal',
                    'renewal',
                    'notice_value',
                    'notice_unit',
                    'end_date',
                    'creditor_id',
                    'mandate',
                    'iban',
                    'match_text',
                    'counterparty_ref',
                    'save_button',
                ],
            },
            this,
        );
    }

    declare private _extract_group: Adw.PreferencesGroup;
    declare private _extract_ref: Adw.EntryRow;
    declare private _name_row: Adw.EntryRow;
    declare private _counterparty: Adw.EntryRow;
    declare private _contract_number: Adw.EntryRow;
    declare private _category: Adw.EntryRow;
    declare private _status: Adw.ComboRow;
    declare private _notes: Adw.EntryRow;
    declare private _amount: Adw.EntryRow;
    declare private _cycle: Adw.ComboRow;
    declare private _tolerance: Adw.EntryRow;
    declare private _account: Adw.ComboRow;
    declare private _payment_method: Adw.ComboRow;
    declare private _start_date: Adw.EntryRow;
    declare private _initial_term: Adw.EntryRow;
    declare private _auto_renewal: Adw.SwitchRow;
    declare private _renewal: Adw.EntryRow;
    declare private _notice_value: Adw.EntryRow;
    declare private _notice_unit: Adw.ComboRow;
    declare private _end_date: Adw.EntryRow;
    declare private _creditor_id: Adw.EntryRow;
    declare private _mandate: Adw.EntryRow;
    declare private _iban: Adw.EntryRow;
    declare private _match_text: Adw.EntryRow;
    declare private _counterparty_ref: Adw.EntryRow;
    declare private _save_button: Adw.ButtonRow;

    private entity!: AppEntity;
    private existing: ContractSummary | null = null;
    private onSaved: () => void = () => {};
    /** The account keys offered, in combo order after the leading "(not stated)". */
    private accounts: string[] = [];

    /** `keys` are the accounts of the entity, offered as the one the contract is paid from. */
    openOver(
        parent: Gtk.Widget,
        entity: AppEntity,
        existing: ContractSummary | null,
        keys: string[],
        onSaved: () => void,
    ): void {
        this.entity = entity;
        this.existing = existing;
        this.onSaved = onSaved;
        // The contract's own account stays offered even when it no longer belongs to the entity —
        // otherwise opening the form would silently re-point the contract at another account.
        const own = existing?.accountKey;
        this.accounts = own && !keys.includes(own) ? [own, ...keys] : keys;
        this.set_title(existing ? _('Edit contract') : _('New contract'));
        this._extract_group.set_visible(appStateIfRead()?.assistant.jobs ?? false);
        this.fillChoices(existing);
        this.fillFields(existing);
        this.present(parent);
    }

    /**
     * Fill the form from a document instead of typing it. The reading only pre-fills these rows —
     * nothing is written until Save, which is also why a contract that does not exist yet can be
     * started this way.
     */
    private _onExtract(): void {
        const ref = textOf(this._extract_ref);
        if (!ref) return;
        new BhVertragVorschlagDialog().openOver(this, {
            entity: this.entity,
            documentRef: ref,
            ...(this.existing ? { contractId: this.existing.id } : {}),
            onApply: (input) => this.applyToRows(input),
        });
    }

    /** The accepted fields into the form rows — the one place the proposal touches this dialog. */
    private applyToRows(input: ContractInput): void {
        const setText = (row: Adw.EntryRow, value: string | null | undefined) => {
            if (value != null) row.set_text(value);
        };
        const setNumber = (row: Adw.EntryRow, value: number | null | undefined) => {
            if (value != null) row.set_text(String(value));
        };
        setText(this._counterparty, input.counterparty);
        setText(this._contract_number, input.contractNumber);
        setText(this._start_date, input.startDate);
        setNumber(this._amount, input.amount);
        setNumber(this._initial_term, input.initialTermMonths);
        setNumber(this._renewal, input.renewalMonths);
        setNumber(this._notice_value, input.noticeValue);
        if (input.cycle != null) this._cycle.set_selected(indexOfOptional(CONTRACT_CYCLES, input.cycle));
        if (input.noticeUnit != null) this._notice_unit.set_selected(indexOfOptional(NOTICE_UNITS, input.noticeUnit));
        if (input.autoRenewal != null) this._auto_renewal.set_active(input.autoRenewal);
        // The name is the one required field and not something a contract document states reliably —
        // offer the provider for it rather than leaving the form unsavable.
        if (!textOf(this._name_row) && input.counterparty) this._name_row.set_text(input.counterparty);
        showToast(_('Fields filled in — check them and save'));
    }

    private fillFields(c: ContractSummary | null): void {
        this._name_row.set_text(c?.name ?? '');
        this._counterparty.set_text(c?.counterparty ?? '');
        this._contract_number.set_text(c?.contractNumber ?? '');
        this._category.set_text(c?.category ?? '');
        this._notes.set_text(c?.notes ?? '');
        this._amount.set_text(numberText(c?.amount));
        this._tolerance.set_text(numberText(c?.amountTolerance));
        this._start_date.set_text(c?.startDate ?? '');
        this._initial_term.set_text(numberText(c?.initialTermMonths));
        this._auto_renewal.set_active(c?.autoRenewal ?? true);
        this._renewal.set_text(numberText(c?.renewalMonths));
        this._notice_value.set_text(numberText(c?.noticeValue));
        this._end_date.set_text(c?.endDate ?? '');
        this._creditor_id.set_text(c?.creditorId ?? '');
        this._mandate.set_text(c?.mandateReference ?? '');
        this._iban.set_text(c?.counterpartyIban ?? '');
        this._match_text.set_text(c?.matchText ?? '');
        this._counterparty_ref.set_text(c?.counterpartyRef ?? '');
    }

    private fillChoices(c: ContractSummary | null): void {
        this._status.set_model(Gtk.StringList.new(CONTRACT_STATUSES.map((s) => STATUS_LABEL[s])));
        this._status.set_selected(Math.max(0, [...CONTRACT_STATUSES].indexOf(c?.status ?? 'active')));
        offer(this._cycle, CONTRACT_CYCLES, (x) => CYCLE_LABEL[x], c?.cycle);
        offer(this._account, this.accounts, (key) => key, c?.accountKey);
        if (this.accounts.length === 0) this._account.set_subtitle(_('No accounts imported yet'));
        offer(this._payment_method, CONTRACT_PAYMENT_METHODS, (m) => PAYMENT_METHOD_LABEL[m], c?.paymentMethod);
        offer(this._notice_unit, NOTICE_UNITS, (u) => NOTICE_UNIT_LABEL[u], c?.noticeUnit);
    }

    private async _onSave(): Promise<void> {
        const name = textOf(this._name_row);
        if (!name) return void (await this.fail(_('The contract needs a name.')));

        const numbers: Record<string, Parsed<number>> = {
            amount: money(textOf(this._amount)),
            amountTolerance: money(textOf(this._tolerance)),
            initialTermMonths: wholeNumber(textOf(this._initial_term)),
            renewalMonths: wholeNumber(textOf(this._renewal)),
            noticeValue: wholeNumber(textOf(this._notice_value)),
        };
        const bad = Object.entries(numbers).find(([, v]) => v === undefined);
        if (bad)
            return void (await this.fail(
                fmt(_('“{field}” is not a number.'), { field: FIELD_LABEL()[bad[0]] ?? bad[0] }),
            ));

        // A notice period is value AND unit — half of it derives no deadline at all, so the form says
        // so rather than saving something that silently shows "no notice period".
        const noticeValue = numbers.noticeValue ?? null;
        const noticeUnit = pick(NOTICE_UNITS, this._notice_unit);
        if ((noticeValue == null) !== (noticeUnit == null)) {
            return void (await this.fail(_('A notice period needs both a number and a unit.')));
        }

        const input: ContractInput = {
            ...(this.existing ? { id: this.existing.id } : {}),
            entityId: this.entity.id,
            name,
            counterparty: textOf(this._counterparty) || null,
            counterpartyRef: textOf(this._counterparty_ref) || null,
            contractNumber: textOf(this._contract_number) || null,
            accountKey: this.accounts[this._account.get_selected() - 1] ?? null,
            category: textOf(this._category) || null,
            amount: numbers.amount ?? null,
            cycle: pick(CONTRACT_CYCLES, this._cycle),
            amountTolerance: numbers.amountTolerance ?? null,
            startDate: textOf(this._start_date) || null,
            initialTermMonths: numbers.initialTermMonths ?? null,
            renewalMonths: numbers.renewalMonths ?? null,
            noticeValue,
            noticeUnit,
            autoRenewal: this._auto_renewal.get_active(),
            endDate: textOf(this._end_date) || null,
            paymentMethod: pick(CONTRACT_PAYMENT_METHODS, this._payment_method),
            creditorId: textOf(this._creditor_id) || null,
            mandateReference: textOf(this._mandate) || null,
            counterpartyIban: textOf(this._iban) || null,
            matchText: textOf(this._match_text) || null,
            status: CONTRACT_STATUSES[this._status.get_selected()] ?? 'active',
            notes: textOf(this._notes) || null,
        };

        this._save_button.set_sensitive(false);
        this._save_button.set_title(_('Saving …'));
        try {
            await runAction('save_contract', input as never, { origin: 'desktop' });
            this.close();
            showToast(this.existing ? _('Contract updated') : _('Contract created'));
            this.onSaved();
        } catch (err) {
            this._save_button.set_sensitive(true);
            this._save_button.set_title(_('Save'));
            await this.fail(errorText(err));
        }
    }

    private fail(message: string): Promise<void> {
        return errorDialog(this, _('Could not save'), message);
    }
}

/** The numeric fields by name, for the "not a number" message. Built on call so it is translated. */
function FIELD_LABEL(): Record<string, string> {
    return {
        amount: _('Amount (€)'),
        amountTolerance: _('Tolerance (€)'),
        initialTermMonths: _('Initial term (months)'),
        renewalMonths: _('Renewal (months)'),
        noticeValue: _('Notice period'),
    };
}

const textOf = (row: Adw.EntryRow): string => row.get_text()?.trim() ?? '';

/** Offer the values of an optional field; the first entry is "(not stated)" and clears it. */
function offer<T>(row: Adw.ComboRow, values: readonly T[], label: (value: T) => string, value: T | null | undefined) {
    row.set_model(Gtk.StringList.new([_('(not stated)'), ...values.map(label)]));
    row.set_selected(indexOfOptional(values, value));
}

/** What an existing value looks like in an entry row: the plain number, or nothing. */
function numberText(value: number | null | undefined): string {
    return value == null ? '' : String(value);
}

/** `1.234,56` and `1234.56`; empty clears the value, unreadable is refused by the caller. */
function money(text: string): Parsed<number> {
    if (text === '') return null;
    return parseGermanInput(text) ?? undefined;
}

/** A count of months or days: whole and not negative, else refused. */
function wholeNumber(text: string): Parsed<number> {
    if (text === '') return null;
    const n = parseGermanInput(text);
    if (n == null || !Number.isInteger(n) || n < 0) return undefined;
    return n;
}

/** The index of `value` in `list` shifted by the leading "(not stated)"; 0 when absent. */
function indexOfOptional<T>(list: readonly T[], value: T | null | undefined): number {
    if (value == null) return 0;
    const i = list.indexOf(value);
    return i < 0 ? 0 : i + 1;
}

/** The enum value a combo with a leading "(not stated)" selects; null for that first entry. */
function pick<T>(list: readonly T[], row: Adw.ComboRow): T | null {
    return list[row.get_selected() - 1] ?? null;
}
