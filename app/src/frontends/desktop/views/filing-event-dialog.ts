/**
 * A letter or notice from the tax office, or a note for the next return: record one, or move the
 * deadline of a recorded one, change its note or delete it.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';
import { FILING_EVENT_TYPES } from '@steuererklaerung/store';

import type { FilingEventItem } from '../../../core/actions/filing-events.ts';
import { filingEventLabel } from '../../../core/actions/filing-events.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { parseGermanInput } from '../../../core/lib/parsing.ts';
import { loadFilingChoices } from '../data/filings.ts';
import { errorText } from '../error-text.ts';
import { _, _p, fmt } from '../i18n.ts';
import { phoneSizeDialog } from '../widgets/responsive.ts';
import { confirmDialog } from './dialogs.ts';
import { markup } from './util.ts';

/** Called with the message to show once something was written. */
export type FilingEventDone = (message: string) => void;

const textOf = (row: Adw.EntryRow): string => (row.get_text() ?? '').trim();

export class BhFilingEventDialog extends Adw.Dialog {
    static {
        GObject.registerClass({ GTypeName: 'BhFilingEventDialog' }, this);
    }

    private readonly filings = loadFilingChoices();
    private readonly filing = new Adw.ComboRow({
        title: _('Tax return'),
        // The names are longer than the space beside the title.
        useSubtitle: true,
        useMarkup: false,
        model: Gtk.StringList.new(this.filings.map((f) => f.label)),
    });
    private readonly type = new Adw.ComboRow({
        title: _('What arrived'),
        model: Gtk.StringList.new(FILING_EVENT_TYPES.map(filingEventLabel)),
    });
    private readonly date = new Adw.EntryRow({ title: _('Date on the letter (YYYY-MM-DD)') });
    private readonly due = new Adw.EntryRow();
    private readonly amount = new Adw.EntryRow({ title: _('Assessed amount (negative for a refund)') });
    private readonly document = new Adw.EntryRow({ title: _('Document (reference, e.g. paperless:42)') });
    private readonly note = new Adw.EntryRow({ title: _p('project', 'Note') });
    private readonly group = new Adw.PreferencesGroup();
    private readonly banner = new Adw.Banner({ revealed: false });

    constructor(
        private readonly event: FilingEventItem | null,
        private readonly done: FilingEventDone,
    ) {
        super();
        this.set_title(event ? filingEventLabel(event.type) : _('Add a letter or note'));
        this.set_content_width(500);
        this.set_child(this.build());
        if (event) {
            this.due.set_text(event.dueDate ?? '');
            this.note.set_text(event.note ?? '');
        } else {
            this.type.connect('notify::selected', () => this.showFieldsOfType());
        }
        this.showFieldsOfType();
    }

    openOver(parent: Gtk.Widget): void {
        phoneSizeDialog(this, this.event ? 340 : 600, parent);
        this.present(parent);
    }

    private get selectedType() {
        return this.event?.type ?? FILING_EVENT_TYPES[this.type.get_selected()] ?? FILING_EVENT_TYPES[0];
    }

    private showFieldsOfType(): void {
        const type = this.selectedType;
        this.amount.set_visible(type === 'notice');
        this.document.set_visible(type !== 'next-year');
        this.due.set_visible(type !== 'next-year');
        this.date.set_visible(type !== 'next-year');
        this.group.set_description(
            type === 'notice'
                ? _(
                      'The objection period is estimated from the date of the notice. The instructions on legal remedies in it are what counts.',
                  )
                : null,
        );
        this.due.set_title(
            type === 'notice' && !this.event
                ? _('Object by (YYYY-MM-DD), empty = estimated')
                : _('Deadline (YYYY-MM-DD)'),
        );
    }

    private build(): Gtk.Widget {
        const group = this.group;
        if (this.event) group.set_title(markup(`${this.event.entityName}: ${this.event.filing}`));
        const rows = this.event
            ? [this.due, this.note]
            : [this.filing, this.type, this.date, this.due, this.amount, this.document, this.note];
        for (const row of rows) group.add(row);

        const box = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 18,
            marginTop: 12,
            marginBottom: 12,
            marginStart: 16,
            marginEnd: 16,
        });
        box.append(group);
        box.append(this.banner);

        const buttons = new Gtk.Box({
            halign: Gtk.Align.END,
            spacing: 12,
            marginTop: 10,
            marginBottom: 12,
            marginStart: 12,
            marginEnd: 12,
        });
        if (this.event) {
            const remove = new Gtk.Button({ label: _('Delete'), cssClasses: ['destructive-action', 'pill'] });
            remove.connect('clicked', () => void this.onRemove(this.event!));
            buttons.append(remove);
        }
        const save = new Gtk.Button({ label: _('Save'), cssClasses: ['suggested-action', 'pill'] });
        save.connect('clicked', () => void this.onSave());
        buttons.append(save);

        const toolbar = new Adw.ToolbarView({
            content: new Gtk.ScrolledWindow({ hexpand: true, vexpand: true, child: box }),
        });
        toolbar.add_top_bar(new Adw.HeaderBar());
        toolbar.add_bottom_bar(buttons);
        if (!this.event && this.filings.length === 0) {
            save.set_sensitive(false);
            this.warn(_('No tax return is recorded as filed yet. Record one with “Filed” first.'));
        }
        return toolbar;
    }

    private async onSave(): Promise<void> {
        const dueDate = textOf(this.due);
        const note = textOf(this.note);
        if (this.event) {
            const patch = { id: this.event.id, dueDate: dueDate || null, note: note || null };
            return this.write('update_filing_event', patch, _('Saved'));
        }
        const filing = this.filings[this.filing.get_selected()];
        if (!filing) return;
        const type = this.selectedType;
        const isNote = type === 'next-year';
        const amountText = type === 'notice' ? textOf(this.amount) : '';
        const assessedAmount = amountText ? parseGermanInput(amountText) : undefined;
        if (assessedAmount === null) {
            this.warn(_('The amount is not a number — please check (comma as the decimal separator).'));
            return;
        }
        const documentRef = textOf(this.document);
        await this.write(
            'record_filing_event',
            {
                entityId: filing.entityId,
                kind: filing.kind,
                period: filing.period,
                type,
                date: isNote ? new Date().toISOString().slice(0, 10) : textOf(this.date),
                ...(!isNote && dueDate ? { dueDate } : {}),
                ...(!isNote && documentRef ? { documentRef } : {}),
                ...(note ? { note } : {}),
                ...(assessedAmount !== undefined ? { assessedAmount } : {}),
            },
            _('Recorded'),
        );
    }

    private async onRemove(event: FilingEventItem): Promise<void> {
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
        this.banner.set_title(markup(message));
        this.banner.set_revealed(true);
    }
}
