/**
 * <BhVertragVorschlagDialog> — what one document says about a contract (ADR 0004, step 5), as a
 * proposal the person accepts field by field.
 *
 * The AI reads the document; this dialog decides nothing. Every field arrives with the passage it was
 * read from and the contract's current value, and only the switches someone leaves on become a write.
 * That is the whole point: a notice period wrong by a month renews a contract for another year, so
 * the reading may not be the thing that saves it.
 *
 * The dialog does not write either — it hands the accepted fields to its caller as a
 * {@link ContractInput}: the detail dialog saves them, the form dialog fills its rows with them, and
 * a contract that does not exist yet therefore stays unsaved until the person presses Save there.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { ContractInput } from '@steuererklaerung/store/model';

import { runAction } from '../../../core/commands/catalog/run.ts';
import {
    type ContractFieldSuggestion,
    type ContractProposal,
    type ContractProposalField,
    contractInputFromProposal,
} from '../../../core/contracts/proposal.ts';
import type { AppEntity } from '../entities.ts';
import { _, fmt } from '../i18n.ts';
import { scoreBadge } from './score-badge.ts';
import { LoadToken, loadIntoStack, markup } from './util.ts';
import Template from './vertrag-vorschlag-dialog.blp?template';
import { PROPOSAL_FIELD_LABEL, proposalValueText } from './vertrag-labels.ts';
import { BhInfoRow } from './info-row.ts';

export interface VorschlagHooks {
    entity: AppEntity;
    /** The document to read, as it is attached to the contract (e.g. `paperless:42`). */
    documentRef: string;
    /** The contract whose values the proposal is compared against; absent while creating one. */
    contractId?: string;
    /** The accepted fields, ready for `saveContractRecord` or for filling a form. */
    onApply: (input: ContractInput) => void;
}

export class BhVertragVorschlagDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhVertragVorschlagDialog',
                Template,
                InternalChildren: [
                    'stack',
                    'error_page',
                    'source_group',
                    'document',
                    'model',
                    'fields_group',
                    'apply_group',
                ],
            },
            this,
        );
    }

    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _source_group: Adw.PreferencesGroup;
    declare private _document: Adw.ActionRow;
    declare private _model: Gtk.Label;
    declare private _fields_group: Adw.PreferencesGroup;
    declare private _apply_group: Adw.PreferencesGroup;

    private readonly token = new LoadToken();
    /** Cancels the running AI call; replaced per load, aborted when the person cancels or closes. */
    private controller: AbortController | null = null;
    private hooks!: VorschlagHooks;
    private proposal: ContractProposal | null = null;
    private hintRows: Adw.ActionRow[] = [];
    /** The switch per offered field — the source of truth for what "accept" means on apply. */
    private switches = new Map<ContractProposalField, Adw.SwitchRow>();

    openOver(parent: Gtk.Widget, hooks: VorschlagHooks): void {
        this.hooks = hooks;
        this.present(parent);
        this.reload();
    }

    /** Closing by Escape or the header button must stop the call too, not just hide it. */
    private _onClosed(): void {
        this.token.next();
        this.controller?.abort();
    }

    /** Stop the AI call and leave; closing drops an answer that arrives anyway. */
    private _onCancel(): void {
        this._onClosed();
        this.close();
    }

    private reload(): void {
        this.controller?.abort();
        const controller = new AbortController();
        this.controller = controller;
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('Could not read the contract data from the document'),
            load: async () =>
                (await runAction(
                    'suggest_contract_from_document',
                    {
                        documentRef: this.hooks.documentRef,
                        entityId: this.hooks.entity.id,
                        ...(this.hooks.contractId ? { id: this.hooks.contractId } : {}),
                    },
                    { origin: 'desktop', context: { signal: controller.signal } },
                )) as ContractProposal,
            fill: (proposal) => this.fill(proposal),
        });
    }

    private fill(proposal: ContractProposal): void {
        this.proposal = proposal;
        // Where the values come from — the document, and the model that read it.
        this._document.set_subtitle(markup(proposal.documentRef));
        this._model.set_label(proposal.model ?? '');
        this._model.set_visible(Boolean(proposal.model));
        this.fillHints(proposal.hints);
        this.fillFields(proposal.fields);
        this._fields_group.set_visible(proposal.fields.length > 0);
        this._apply_group.set_visible(proposal.fields.length > 0);
    }

    private fillHints(hints: readonly string[]): void {
        for (const row of this.hintRows) this._source_group.remove(row);
        this.hintRows = hints.map((hint) => {
            const row = new BhInfoRow(hint, '', 'warning');
            row.set_title_lines(3);
            this._source_group.add(row);
            return row;
        });
    }

    /** One switch per field the document states, pre-set to the ones that would really change. */
    private fillFields(fields: readonly ContractFieldSuggestion[]): void {
        for (const row of this.switches.values()) this._fields_group.remove(row);
        this.switches = new Map();
        const labels = PROPOSAL_FIELD_LABEL();
        for (const field of fields) {
            const row = new Adw.SwitchRow({
                // markup-ok: numbers / catalogue text only
                title: labels[field.field],
                subtitle: markup(fieldSubtitle(field)),
                active: field.differs,
            });
            row.set_subtitle_lines(4);
            row.add_prefix(scoreBadge(field.confidence));
            this._fields_group.add(row);
            this.switches.set(field.field, row);
        }
    }

    private _onApply(): void {
        if (!this.proposal) return;
        const accepted = [...this.switches.entries()].filter(([, row]) => row.get_active()).map(([field]) => field);
        this.close();
        if (accepted.length > 0) this.hooks.onApply(contractInputFromProposal(this.proposal, accepted));
    }
}

/** The value, the value it replaces, and the passage behind both. */
function fieldSubtitle(field: ContractFieldSuggestion): string {
    const proposed = proposalValueText(field.field, field.value);
    const head = field.differs
        ? field.current === undefined
            ? proposed
            : fmt(_('{old} → {new}'), { old: proposalValueText(field.field, field.current), new: proposed })
        : fmt(_('{value} — already recorded that way'), { value: proposed });
    return `${head}\n„${field.snippet}“`;
}
