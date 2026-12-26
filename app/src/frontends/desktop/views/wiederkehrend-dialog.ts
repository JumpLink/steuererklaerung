/**
 * Creating and editing a recurring-invoice schedule.
 *
 * The dashboard reminds when one comes due and the button beside it issues the invoice, but the
 * SCHEDULE itself could only be written by editing the manifest by hand. The one recurring revenue
 * an app like this exists to not forget was configurable in a text editor and nowhere else.
 *
 * The line items are the reason this is a dialog and not a settings row: a schedule has one or more
 * of them, each with title, quantity, unit price and VAT — a repeating sub-form no list row can
 * hold. The rest (customer, interval, period) is a handful of fields around it.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import {
    listSchedules,
    nextPeriod,
    slugForSchedule,
    uniqueScheduleId,
} from '../../../core/actions/recurring-schedules.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { issuerNameFor } from '../../../core/actions/recurring-invoices.ts';
import type { MailTemplate } from '../../../core/config/index.ts';
import type { Project } from '../../../core/config/schema/project.ts';
import type { RecurringInvoice, RecurringItem } from '../../../core/config/schema/recurring.ts';
import {
    GREETING_MISSING,
    HEADER_PLACEHOLDERS,
    buildHeader,
    buildHeaderWithWarnings,
    resolveAddressing,
} from '../../../core/invoices/header-template.ts';
import { contactDisplayName } from '@steuererklaerung/store';
import { loadCustomerContacts } from '../data/contacts.ts';
import { loadEntityProjects } from '../data/projects.ts';
import { loadInvoicing } from '../data/settings.ts';
import { parseGermanInput } from '../../../core/lib/parsing.ts';
import type { AppEntity } from '../entities.ts';
import { markup } from './util.ts';
import { _, _p, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import Template from './wiederkehrend-dialog.blp?template';

/** The rhythms a person actually bills in, in months, in the order of the template. */
const INTERVALS = [1, 3, 6, 12];

export type ScheduleResult = (message: string, changed: boolean) => void;

export class BhWiederkehrendDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhWiederkehrendDialog',
                Template,
                InternalChildren: [
                    'banner',
                    'customer',
                    'contact',
                    'project',
                    'mail_template',
                    'email',
                    'description',
                    'notes',
                    'interval',
                    'start',
                    'end',
                    'items_group',
                    'letter_group',
                    'formality',
                    'greeting',
                    'closing',
                    'header_view',
                    'addressed',
                    'preview',
                ],
            },
            this,
        );
    }

    declare private _banner: Adw.Banner;
    declare private _customer: Adw.EntryRow;
    declare private _contact: Adw.ComboRow;
    declare private _project: Adw.ComboRow;
    declare private _mail_template: Adw.ComboRow;
    declare private _email: Adw.EntryRow;
    declare private _description: Adw.EntryRow;
    declare private _notes: Adw.EntryRow;
    declare private _interval: Adw.ComboRow;
    declare private _start: Adw.EntryRow;
    declare private _end: Adw.EntryRow;
    declare private _items_group: Adw.PreferencesGroup;
    declare private _letter_group: Adw.PreferencesGroup;
    declare private _formality: Adw.ComboRow;
    declare private _greeting: Adw.EntryRow;
    declare private _closing: Adw.EntryRow;
    declare private _header_view: Gtk.TextView;
    declare private _addressed: Gtk.Label;
    declare private _preview: Gtk.Label;

    private readonly entity: AppEntity;
    private readonly existing: RecurringInvoice | null;
    private readonly done: ScheduleResult;
    private readonly mailTemplates: MailTemplate[];
    /** Selectable customers, in combo order after the leading "keiner" entry. */
    private readonly contactChoices: Array<{ id: string; label: string }> = [];
    private readonly allProjects: Project[];
    /** Projects of the selected contact, in combo order after the leading "keins" entry. */
    private projectChoices: Project[] = [];
    private readonly itemRows: Array<{
        title: Adw.EntryRow;
        quantity: Adw.EntryRow;
        price: Adw.EntryRow;
        vat: Adw.EntryRow;
    }> = [];

    constructor(entity: AppEntity, existing: RecurringInvoice | null, done: ScheduleResult) {
        super();
        this.entity = entity;
        this.existing = existing;
        this.done = done;
        this.allProjects = loadEntityProjects(entity.id);
        this.mailTemplates = loadInvoicing(entity).mailTemplates;

        this.set_title(existing ? _('Edit recurring schedule') : _('New recurring schedule'));
        this.loadContactChoices();
        this.fillMailTemplates();
        this._letter_group.set_description(
            fmt(
                _(
                    'Text above the line items. Placeholders: {list}. Empty = the entity’s default text (Settings → Invoicing).',
                ),
                {
                    list: Object.keys(HEADER_PLACEHOLDERS)
                        .map((k) => `{${k}}`)
                        .join(' '),
                },
            ),
        );
        this.connectFields();
        this.fill();
    }

    private connectFields(): void {
        // Changing the rhythm or the start recomputes the end — the two belong together, and a
        // yearly schedule whose period is three months long bills a quarter of what it should.
        this._interval.connect('notify::selected', () => this.syncEnd());
        this._start.connect('apply', () => this.syncEnd());
        this._header_view.get_buffer().connect('changed', () => this.updatePreview());
        this._formality.connect('notify::selected', () => this.updatePreview());
        this._greeting.connect('changed', () => this.updatePreview());
        this._closing.connect('changed', () => this.updatePreview());
    }

    private fillMailTemplates(): void {
        this._mail_template.set_model(
            Gtk.StringList.new([_('as project/default'), ...this.mailTemplates.map((t) => t.name)]),
        );
        this._mail_template.set_selected(
            Math.max(0, this.mailTemplates.findIndex((t) => t.id === this.existing?.mailTemplateId) + 1),
        );
        this._mail_template.set_sensitive(this.mailTemplates.length > 0);
    }

    /** The entity's customers (plus the schedule's current contact, even if it is not one any more). */
    private loadContactChoices(): void {
        const current = this.existing?.customer.contactId;
        const contacts = loadCustomerContacts(this.entity.id, current);
        for (const c of contacts) this.contactChoices.push({ id: c.id, label: contactDisplayName(c) });
        // A contact that no longer exists stays selectable, so saving does not drop the link unasked.
        if (current && !this.contactChoices.some((c) => c.id === current)) {
            this.contactChoices.push({ id: current, label: fmt(_('Unknown contact ({id})'), { id: current }) });
        }
        this._contact.set_model(
            Gtk.StringList.new([_p('contact', '— none —'), ...this.contactChoices.map((c) => c.label)]),
        );
        this._contact.set_selected(Math.max(0, this.contactChoices.findIndex((c) => c.id === current) + 1));
        this._contact.connect('notify::selected', () => {
            const picked = this.selectedContactId();
            if (picked && !(this._customer.get_text() ?? '').trim()) {
                this._customer.set_text(this.contactChoices.find((c) => c.id === picked)?.label ?? '');
            }
            this.refreshProjects(null);
            this.updatePreview();
        });
        this.refreshProjects(this.existing?.projectId ?? null);
        this._project.connect('notify::selected', () => this.updatePreview());
    }

    private selectedContactId(): string | undefined {
        return this.contactChoices[this._contact.get_selected() - 1]?.id;
    }

    private selectedProject(): Project | undefined {
        return this.projectChoices[this._project.get_selected() - 1];
    }

    /** Offer only the projects of the chosen customer; keep `keep` selected when it is among them. */
    private refreshProjects(keep: string | null): void {
        const contactId = this.selectedContactId();
        this.projectChoices = contactId ? this.allProjects.filter((p) => p.contactId === contactId) : [];
        this._project.set_model(
            Gtk.StringList.new([_p('project', '— none —'), ...this.projectChoices.map((p) => p.name)]),
        );
        this._project.set_selected(Math.max(0, this.projectChoices.findIndex((p) => p.id === keep) + 1));
        this._project.set_sensitive(this.projectChoices.length > 0);
        this._project.set_subtitle(
            !contactId
                ? _('Pick a customer contact first')
                : this.projectChoices.length === 0
                  ? _('This customer has no project yet (Projects view)')
                  : '',
        );
    }

    private selectedFormality(): 'du' | 'sie' {
        return this._formality.get_selected() === 1 ? 'sie' : 'du';
    }

    private headerText(): string {
        const buffer = this._header_view.get_buffer();
        return buffer.get_text(buffer.get_start_iter(), buffer.get_end_iter(), false);
    }

    /** Render the template against the form as it stands; a bad placeholder shows its error instead. */
    private updatePreview(): void {
        const customer = (this._customer.get_text() ?? '').trim() || _('Customer');
        const project = this.selectedProject();
        const draft = {
            ...this.existing,
            projectId: project?.id,
            customer: {
                ...this.existing?.customer,
                name: customer,
                greeting: (this._greeting.get_text() ?? '').trim() || undefined,
                formality: this.selectedFormality(),
                closing: (this._closing.get_text() ?? '').trim() || undefined,
            },
            description: (this._description.get_text() ?? '').trim() || undefined,
            domains: this.existing?.domains ?? [],
            nextPeriod: { start: (this._start.get_text() ?? '').trim(), end: (this._end.get_text() ?? '').trim() },
            items: this.itemRows.map((r) => ({ title: (r.title.get_text() ?? '').trim() })).filter((i) => i.title),
            header: this.headerText(),
        } as RecurringInvoice;
        try {
            const inv = loadInvoicing(this.entity);
            const rendered = buildHeaderWithWarnings(
                draft,
                {
                    defaultHeader: inv.defaultHeader,
                    defaultClosing: inv.defaultClosing,
                    defaultHeaderSie: inv.defaultHeaderSie,
                    defaultClosingSie: inv.defaultClosingSie,
                    issuerName: issuerNameFor(this.entity.id),
                },
                project,
            );
            const { greeting, formality, greetingFrom } = resolveAddressing(draft, project);
            const from = {
                project: _('from the project'),
                contract: _('from the contract'),
                none: _('not set'),
            }[greetingFrom];
            this._addressed.set_label(
                fmt(_('Addressed: {name} ({source}), {formality}'), {
                    name: greeting || '—',
                    source: from,
                    formality: formality === 'sie' ? 'Sie' : 'du',
                }),
            );
            const missing = rendered?.warnings.includes(GREETING_MISSING)
                ? `\n\n⚠ ${_('Salutation missing – add a contact person to the project or the contract')}`
                : '';
            this._preview.set_label(
                rendered
                    ? rendered.text + missing
                    : _('No cover letter (set neither here nor as the entity’s default).'),
            );
        } catch (err) {
            this._preview.set_label(errorText(err));
        }
    }

    private fill(): void {
        const e = this.existing;
        const months = e?.intervalMonths ?? 12;
        this._interval.set_selected(
            Math.max(
                0,
                INTERVALS.findIndex((m) => m === months),
            ),
        );
        if (e) {
            this._customer.set_text(e.customer.name);
            this._email.set_text(e.customer.email ?? '');
            this._description.set_text(e.description ?? '');
            this._notes.set_text(e.notes ?? '');
            this._formality.set_selected(e.customer.formality === 'sie' ? 1 : 0);
            this._greeting.set_text(e.customer.greeting ?? '');
            this._closing.set_text(e.customer.closing ?? '');
            this._header_view.get_buffer().set_text(e.header ?? '', -1);
            this._start.set_text(e.nextPeriod.start);
            this._end.set_text(e.nextPeriod.end);
            for (const item of e.items) this.addItemRow(item);
            this.updatePreview();
            return;
        }
        // A fresh schedule starts today and runs one interval — the shape of nearly every real one,
        // and a starting point beats an empty date field nobody knows the format of.
        const today = new Date().toISOString().slice(0, 10);
        this._start.set_text(today);
        this._end.set_text(nextPeriod({ start: today, end: today }, months).start);
        this.syncEnd();
        this.addItemRow(null);
        this.updatePreview();
    }

    /** The end of the period the current start + rhythm imply (the day before the next start). */
    private syncEnd(): void {
        const start = (this._start.get_text() ?? '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return;
        const months = INTERVALS[this._interval.get_selected()] ?? 12;
        this._end.set_text(nextPeriod({ start, end: start }, months).end);
    }

    private addItemRow(item: RecurringItem | null): { title: Adw.EntryRow } {
        const title = new Adw.EntryRow({ title: _('Line item (max. 40 characters)') });
        const quantity = new Adw.EntryRow({ title: _('Quantity') });
        const price = new Adw.EntryRow({ title: _('Net per unit (€)') });
        const vat = new Adw.EntryRow({ title: _('VAT rate (%)') });
        title.set_text(item?.title ?? '');
        quantity.set_text(String(item?.quantity ?? 1));
        price.set_text(item ? String(item.unitPrice) : '');
        vat.set_text(String(item?.vatRate ?? 19));

        const remove = new Gtk.Button({ iconName: 'user-trash-symbolic', valign: Gtk.Align.CENTER });
        remove.add_css_class('flat');
        remove.set_tooltip_text(_('Remove line item'));
        remove.connect('clicked', () => {
            for (const row of [title, quantity, price, vat]) {
                row.set_text('');
                row.set_visible(false);
            }
        });
        title.add_suffix(remove);

        for (const row of [title, quantity, price, vat]) this._items_group.add(row);
        this.itemRows.push({ title, quantity, price, vat });
        return { title };
    }

    private _onAddItem(): void {
        this.addItemRow(null).title.grab_focus();
    }

    private async _onSave(): Promise<void> {
        const customer = (this._customer.get_text() ?? '').trim();
        if (!customer) return this.warn(_('The customer name is missing.'));

        const start = (this._start.get_text() ?? '').trim();
        const end = (this._end.get_text() ?? '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
            return this.warn(_('The period must be in YYYY-MM-DD format.'));
        }
        if (end < start) return this.warn(_('The period ends before it begins.'));

        const items: RecurringItem[] = [];
        for (const row of this.itemRows) {
            const label = (row.title.get_text() ?? '').trim();
            if (!label) continue; // a removed or never-filled row
            const price = parseGermanInput(row.price.get_text() ?? '');
            if (price == null) return this.warn(fmt(_('“{item}”: the net amount is not a number.'), { item: label }));
            const quantity = parseGermanInput(row.quantity.get_text() ?? '') ?? 1;
            const vat = parseGermanInput(row.vat.get_text() ?? '') ?? 19;
            items.push({ title: label.slice(0, 40), quantity, unitPrice: price, vatRate: vat });
        }
        if (items.length === 0) return this.warn(_('At least one line item with a designation and an amount.'));

        const months = INTERVALS[this._interval.get_selected()] ?? 12;
        const description = (this._description.get_text() ?? '').trim();
        const email = (this._email.get_text() ?? '').trim();
        const greeting = (this._greeting.get_text() ?? '').trim();
        const closing = (this._closing.get_text() ?? '').trim();
        const header = this.headerText().trim();
        // Fail at save, not at invoice time: a typo'd placeholder would otherwise surface months later.
        try {
            if (header)
                buildHeader(
                    {
                        ...this.existing,
                        customer: { name: customer, formality: this.selectedFormality() },
                        header,
                        nextPeriod: { start, end },
                        items,
                        domains: [],
                    } as unknown as RecurringInvoice,
                    {},
                );
        } catch (err) {
            return this.warn(errorText(err));
        }

        try {
            const id =
                this.existing?.id ??
                uniqueScheduleId(
                    slugForSchedule(customer, description),
                    listSchedules(this.entity.id).map((s) => s.id),
                );
            await runAction(
                'save_schedule',
                {
                    schedule: {
                        ...this.existing,
                        id,
                        entityId: this.entity.id,
                        status: this.existing?.status ?? 'active',
                        projectId: this.selectedProject()?.id,
                        mailTemplateId: this.mailTemplates[this._mail_template.get_selected() - 1]?.id,
                        customer: {
                            ...this.existing?.customer,
                            name: customer,
                            contactId: this.selectedContactId(),
                            ...(email ? { email } : {}),
                            greeting: greeting || undefined,
                            formality: this.selectedFormality(),
                            closing: closing || undefined,
                        },
                        header: header || undefined,
                        ...(description ? { description } : {}),
                        notes: (this._notes.get_text() ?? '').trim() || undefined,
                        domains: this.existing?.domains ?? [],
                        intervalMonths: months,
                        nextPeriod: { start, end },
                        reminderLeadDays: this.existing?.reminderLeadDays ?? 28,
                        currency: this.existing?.currency ?? 'EUR',
                        items,
                    } as RecurringInvoice,
                },
                { origin: 'desktop' },
            );
            this.done(
                this.existing
                    ? fmt(_('“{name}” saved'), { name: customer })
                    : fmt(_('“{name}” created'), { name: customer }),
                true,
            );
            this.close();
        } catch (err) {
            this.warn(fmt(_('Could not save: {error}'), { error: errorText(err) }));
        }
    }

    private warn(message: string): void {
        this._banner.set_title(markup(message));
        this._banner.set_revealed(true);
    }
}
