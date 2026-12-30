/**
 * <BhNachrichtFormDialog> — write a draft to the tax office, or change one. It may be incomplete: what is
 * missing shows up in <BhNachrichtDialog>, where it is checked and sent.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';
import {
    TAX_OFFICE_MESSAGE_TYPES,
    type TaxOfficeMessageDetails,
    type TaxOfficeMessageType,
} from '@steuererklaerung/store/model';

import type { FilingChoice, FilingEventItem } from '../../../core/actions/filing-events.ts';
import type { TaxOfficeMessageView } from '../../../core/actions/tax-office-messages.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { detailsFor, isObjection } from '../../../core/elster/tax-office-message.ts';
import {
    supplementLabel,
    suspensionLabel,
    taxOfficeMessageLabel,
} from '../../../core/elster/tax-office-message-label.ts';
import { errorText } from '../error-text.ts';
import { _ } from '../i18n.ts';
import { phoneSizeDialog } from '../widgets/responsive.ts';
import { BhBelegSucheDialog } from './beleg-suche-dialog.ts';
import { confirmDialog } from './dialogs.ts';
import { BhNachrichtDateiRow } from './nachricht-datei-row.ts';
import Template from './nachricht-form-dialog.blp?template';
import { markup } from './util.ts';

const SUSPENSIONS = ['none', 'full', 'partial'] as const;
const SUPPLEMENTS = ['reasons', 'widen', 'narrow', 'several'] as const;

/** What the form starts with: a draft to change, a letter to answer, or nothing. */
export interface NachrichtStart {
    draft?: TaxOfficeMessageView;
    letter?: FilingEventItem;
    filings: readonly FilingChoice[];
}

const textOf = (row: Adw.EntryRow): string => (row.get_text() ?? '').trim();
const isDate = (text: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(text);

/** A letter asks for something; a notice is objected to. */
const typeFor = ({ draft, letter }: NachrichtStart): TaxOfficeMessageType =>
    draft?.type ?? (letter?.type === 'notice' ? 'objection' : 'documents');

/** The return it is about first, also one the register does not list. */
function choicesFor({ draft, letter, filings }: NachrichtStart): FilingChoice[] {
    const about = draft ?? letter;
    if (!about) return [...filings];
    const { entityId, kind, period, filing, entityName } = about;
    return [{ entityId, kind, period, label: `${filing} · ${entityName}` }];
}

export class BhNachrichtFormDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhNachrichtFormDialog',
                Template,
                InternalChildren: [
                    'fields',
                    'filing',
                    'type',
                    'extend_to',
                    'by_person',
                    'notice_date',
                    'supplement',
                    'suspension',
                    'objection_ticket',
                    'subject_group',
                    'words',
                    'subject',
                    'text',
                    'files',
                    'banner',
                    'save',
                ],
            },
            this,
        );
    }

    declare private _fields: Adw.PreferencesGroup;
    declare private _filing: Adw.ComboRow;
    declare private _type: Adw.ComboRow;
    declare private _extend_to: Adw.EntryRow;
    declare private _by_person: Adw.SwitchRow;
    declare private _notice_date: Adw.EntryRow;
    declare private _supplement: Adw.ComboRow;
    declare private _suspension: Adw.ComboRow;
    declare private _objection_ticket: Adw.EntryRow;
    declare private _subject_group: Adw.PreferencesGroup;
    declare private _words: Adw.PreferencesGroup;
    declare private _subject: Adw.EntryRow;
    declare private _text: Gtk.TextBuffer;
    declare private _files: Adw.PreferencesGroup;
    declare private _banner: Adw.Banner;
    declare private _save: Gtk.Button;

    private readonly filings: readonly FilingChoice[];
    private readonly attached: BhNachrichtDateiRow[] = [];
    private opener: Gtk.Widget | null = null;
    /** What the form held when it opened, so that closing it asks only about real changes. */
    private untouched = '';

    constructor(
        private readonly start: NachrichtStart,
        private readonly saved: (message: TaxOfficeMessageView) => void,
    ) {
        super();
        this.filings = choicesFor(start);
        this._filing.set_model(Gtk.StringList.new(this.filings.map((f) => f.label)));
        this._type.set_model(Gtk.StringList.new(TAX_OFFICE_MESSAGE_TYPES.map(taxOfficeMessageLabel)));
        this._suspension.set_model(Gtk.StringList.new(SUSPENSIONS.map(suspensionLabel)));
        this._supplement.set_model(Gtk.StringList.new(SUPPLEMENTS.map(supplementLabel)));
        this._type.set_selected(TAX_OFFICE_MESSAGE_TYPES.indexOf(typeFor(start)));
        this.fill();
        this._onTypeChanged();
        if (this.filings.length === 0) {
            this._save.set_sensitive(false);
            this.warn(_('There is no tax return here yet that a message could be about.'));
        }
        this.untouched = this.content();
    }

    openOver(parent: Gtk.Widget): void {
        this.opener = parent;
        phoneSizeDialog(this, 760, parent);
        this.present(parent);
    }

    private fill(): void {
        const { draft, letter } = this.start;
        if (!draft) {
            if (letter?.type === 'notice') this._notice_date.set_text(letter.date);
            return;
        }
        const { extendTo, byPerson, noticeDate, supplement, suspension, objectionTicket } = draft.details;
        this._subject.set_text(draft.subject ?? '');
        this._text.set_text(draft.text ?? '', -1);
        this._extend_to.set_text(extendTo ?? '');
        this._by_person.set_active(byPerson ?? false);
        this._notice_date.set_text(noticeDate ?? '');
        this._supplement.set_selected(Math.max(0, SUPPLEMENTS.indexOf(supplement ?? 'reasons')));
        this._suspension.set_selected(Math.max(0, SUSPENSIONS.indexOf(suspension ?? 'none')));
        this._objection_ticket.set_text(objectionTicket ?? '');
        for (const { documentRef, name } of draft.files) this.attach(documentRef, name);
    }

    private get selectedType(): TaxOfficeMessageType {
        return TAX_OFFICE_MESSAGE_TYPES[this._type.get_selected()] ?? 'message';
    }

    private _onTypeChanged(): void {
        const type = this.selectedType;
        const later = type === 'objection-supplement' || type === 'objection-withdrawal';
        this._extend_to.set_visible(type === 'extension');
        this._by_person.set_visible(type === 'extension');
        this._notice_date.set_visible(isObjection(type));
        this._supplement.set_visible(type === 'objection-supplement');
        this._suspension.set_visible(type === 'objection' || type === 'objection-supplement');
        this._objection_ticket.set_visible(later);
        this._subject_group.set_visible(type === 'message' || type === 'objection' || type === 'objection-supplement');
        this._words.set_visible(type !== 'objection-withdrawal');
        this._files.set_visible(type !== 'objection-withdrawal');
        this._words.set_title(
            type === 'extension' || isObjection(type)
                ? _('Your reasons')
                : type === 'documents'
                  ? _('A few words')
                  : '',
        );
        this._fields.set_description(
            type === 'documents'
                ? _(
                      'ELSTER takes documents only with the certificate of an organisation, or with a personal one that was registered with the tax ID.',
                  )
                : null,
        );
    }

    private details(): TaxOfficeMessageDetails {
        const type = this.selectedType;
        const optional = (row: Adw.EntryRow) => textOf(row) || undefined;
        return {
            extendTo: optional(this._extend_to),
            byPerson: this._by_person.get_active(),
            noticeDate: optional(this._notice_date),
            suspension: SUSPENSIONS[this._suspension.get_selected()] ?? 'none',
            supplement: type === 'objection-supplement' ? SUPPLEMENTS[this._supplement.get_selected()] : undefined,
            objectionTicket: optional(this._objection_ticket),
        };
    }

    private get plainText(): string {
        const [from, to] = this._text.get_bounds();
        return this._text.get_text(from, to, false).trim();
    }

    private content(): string {
        const { selectedType, plainText } = this;
        const files = this.attached.map((row) => row.file);
        return JSON.stringify([selectedType, textOf(this._subject), plainText, this.details(), files]);
    }

    private attach(documentRef: string, name: string): void {
        const row = new BhNachrichtDateiRow(documentRef, name, (gone) => {
            this._files.remove(gone);
            this.attached.splice(this.attached.indexOf(gone), 1);
        });
        this.attached.push(row);
        this._files.add(row);
    }

    private _onAttach(): void {
        const filing = this.filings[this._filing.get_selected()];
        if (!filing) return;
        new BhBelegSucheDialog(filing.entityId, ({ id, title }) => this.attach(id, title)).openOver(
            this,
            this.opener ?? this,
        );
    }

    private async _onSave(): Promise<void> {
        const filing = this.filings[this._filing.get_selected()];
        if (!filing) return;
        const type = this.selectedType;
        const details = detailsFor(type, this.details());
        if ([details.extendTo, details.noticeDate].some((date) => date && !isDate(date))) {
            this.warn(_('The date must be in the format YYYY-MM-DD.'));
            return;
        }
        const { draft, letter } = this.start;
        const { entityId, kind, period } = filing;
        const withdrawal = type === 'objection-withdrawal';
        this._save.set_sensitive(false);
        try {
            const message = (await runAction(
                'write_tax_office_message',
                {
                    ...(draft ? { id: draft.id } : {}),
                    entityId,
                    kind,
                    period,
                    type,
                    subject: this._subject_group.get_visible() ? textOf(this._subject) : '',
                    text: withdrawal ? '' : this.plainText,
                    ...details,
                    ...eventOf(draft?.eventId ?? letter?.id),
                    files: withdrawal ? [] : this.attached.map((row) => row.file),
                },
                { origin: 'desktop' },
            )) as TaxOfficeMessageView;
            this.force_close();
            this.saved(message);
        } catch (err) {
            this.warn(errorText(err));
        } finally {
            this._save.set_sensitive(true);
        }
    }

    private async _onCancel(): Promise<void> {
        if (this.content() !== this.untouched) {
            const leave = await confirmDialog(this, {
                heading: _('Discard what you wrote?'),
                body: _('It is not saved yet.'),
                confirmLabel: _('Discard'),
                destructive: true,
            });
            if (!leave) return;
        }
        this.force_close();
    }

    private warn(message: string): void {
        this._banner.set_title(markup(message));
        this._banner.set_revealed(true);
    }
}

const eventOf = (eventId: string | null | undefined) => (eventId ? { eventId } : {});
