/**
 * A letter or notice from the tax office, or a note for the next return: record one, or move the
 * deadline of a recorded one, change its note or delete it.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';
import { FILING_EVENT_TYPES } from '@steuererklaerung/store/model';

import type { FilingChoice, FilingEventItem } from '../../../core/actions/filing-events.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { filingEventLabel } from '../../../core/elster/filing-event-label.ts';
import { parseGermanInput } from '../../../core/lib/parsing.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { phoneSizeDialog } from '../widgets/responsive.ts';
import { confirmDialog } from './dialogs.ts';
import Template from './filing-event-dialog.blp?template';
import { markup } from './util.ts';

/** Called with the message to show once something was written. */
export type FilingEventDone = (message: string) => void;

const textOf = (row: Adw.EntryRow): string => (row.get_text() ?? '').trim();

export class BhFilingEventDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhFilingEventDialog',
                Template,
                InternalChildren: [
                    'fields',
                    'filing',
                    'type',
                    'date',
                    'due',
                    'amount',
                    'document',
                    'note',
                    'banner',
                    'answer',
                    'remove',
                    'save',
                ],
            },
            this,
        );
    }

    declare private _fields: Adw.PreferencesGroup;
    declare private _filing: Adw.ComboRow;
    declare private _type: Adw.ComboRow;
    declare private _date: Adw.EntryRow;
    declare private _due: Adw.EntryRow;
    declare private _amount: Adw.EntryRow;
    declare private _document: Adw.EntryRow;
    declare private _note: Adw.EntryRow;
    declare private _banner: Adw.Banner;
    declare private _answer: Gtk.Button;
    declare private _remove: Gtk.Button;
    declare private _save: Gtk.Button;

    /** @param event the entry to change; null records a new one, about one of `filings`. */
    constructor(
        private readonly event: FilingEventItem | null,
        private readonly filings: readonly FilingChoice[],
        private readonly done: FilingEventDone,
        /** Write to the tax office about a recorded entry. */
        private readonly answer: (event: FilingEventItem) => void,
    ) {
        super();
        this._filing.set_model(Gtk.StringList.new(this.filings.map((f) => f.label)));
        this._type.set_model(Gtk.StringList.new(FILING_EVENT_TYPES.map(filingEventLabel)));
        this._filing.set_visible(!event);
        this._type.set_visible(!event);
        this._remove.set_visible(event != null);
        this._answer.set_visible(event != null && event.type !== 'next-year');
        this._answer.set_label(event?.type === 'notice' ? _('Object') : _('Answer'));
        if (event) {
            this.set_title(filingEventLabel(event.type));
            this._fields.set_title(markup(`${event.entityName}: ${event.filing}`));
            this._due.set_text(event.dueDate ?? '');
            this._note.set_text(event.note ?? '');
        } else if (this.filings.length === 0) {
            this._save.set_sensitive(false);
            this.warn(_('No tax return is recorded as filed yet. Record one with “Filed” first.'));
        }
        this._onTypeChanged();
    }

    openOver(parent: Gtk.Widget): void {
        phoneSizeDialog(this, this.event ? 340 : 600, parent);
        this.present(parent);
    }

    private get selectedType() {
        return this.event?.type ?? FILING_EVENT_TYPES[this._type.get_selected()] ?? FILING_EVENT_TYPES[0];
    }

    /** A recorded entry keeps what it is: only its deadline and its note can be changed. */
    private _onTypeChanged(): void {
        const type = this.selectedType;
        const isNew = !this.event;
        this._amount.set_visible(isNew && type === 'notice');
        this._document.set_visible(isNew && type !== 'next-year');
        this._date.set_visible(isNew && type !== 'next-year');
        this._due.set_visible(type !== 'next-year');
        this._fields.set_description(
            type === 'notice'
                ? _(
                      'The objection period is estimated from the date of the notice. The instructions on legal remedies in it are what counts.',
                  )
                : null,
        );
        this._due.set_title(
            type === 'notice' && isNew ? _('Object by (YYYY-MM-DD), empty = estimated') : _('Deadline (YYYY-MM-DD)'),
        );
    }

    private async _onSave(): Promise<void> {
        const dueDate = textOf(this._due);
        const note = textOf(this._note);
        if (this.event) {
            const patch = { id: this.event.id, dueDate: dueDate || null, note: note || null };
            return this.write('update_filing_event', patch, _('Saved'));
        }
        const filing = this.filings[this._filing.get_selected()];
        if (!filing) return;
        const type = this.selectedType;
        const isNote = type === 'next-year';
        const amountText = type === 'notice' ? textOf(this._amount) : '';
        const assessedAmount = amountText ? parseGermanInput(amountText) : undefined;
        if (assessedAmount === null) {
            this.warn(_('The amount is not a number — please check (comma as the decimal separator).'));
            return;
        }
        const documentRef = textOf(this._document);
        await this.write(
            'record_filing_event',
            {
                entityId: filing.entityId,
                kind: filing.kind,
                period: filing.period,
                type,
                date: isNote ? new Date().toISOString().slice(0, 10) : textOf(this._date),
                ...(!isNote && dueDate ? { dueDate } : {}),
                ...(!isNote && documentRef ? { documentRef } : {}),
                ...(note ? { note } : {}),
                ...(assessedAmount !== undefined ? { assessedAmount } : {}),
            },
            _('Recorded'),
        );
    }

    private _onAnswer(): void {
        const { event } = this;
        if (!event) return;
        this.close();
        this.answer(event);
    }

    private async _onRemove(): Promise<void> {
        const { event } = this;
        if (!event) return;
        const ok = await confirmDialog(this, {
            heading: _('Delete this entry?'),
            body: _(
                'The document stays attached to the tax return. An entry you have dealt with is better marked as done.',
            ),
            confirmLabel: _('Delete'),
            destructive: true,
        });
        if (ok) await this.write('remove_filing_event', { id: event.id }, _('Deleted'));
    }

    private async write(action: string, input: Record<string, unknown>, message: string): Promise<void> {
        for (const date of [input.date, input.dueDate]) {
            if (date == null || /^\d{4}-\d{2}-\d{2}$/.test(String(date))) continue;
            this.warn(_('The date must be in the format YYYY-MM-DD.'));
            return;
        }
        try {
            await runAction(action, input, { origin: 'desktop' });
            this.done(message);
            this.close();
        } catch (err) {
            this.warn(fmt(_('Could not record: {error}'), { error: errorText(err) }));
        }
    }

    private warn(message: string): void {
        this._banner.set_title(markup(message));
        this._banner.set_revealed(true);
    }
}
