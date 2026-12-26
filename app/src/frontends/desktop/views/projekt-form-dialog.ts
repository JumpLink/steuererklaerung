/**
 * <BhProjektFormDialog> — create / edit a project.
 *
 * An Adw.PreferencesDialog: the project's own fields on top (Name, Kunde as a contact picker,
 * Domains), then the Kontaktperson the cover letters address (Anrede, Vorname, Anredeform) and a
 * note. Writes go through the project actions, so the same checks as the CLI apply — a customer that
 * does not exist, or a change of customer while a contract belongs to the project, comes back as a
 * message instead of a half-saved state.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { contactDisplayName } from '@steuererklaerung/store';
import type { MailTemplate } from '../../../core/config/index.ts';
import { addProject, type Contact, type Project, updateProject } from '../data/projects.ts';
import { loadInvoicing } from '../data/settings.ts';
import type { AppEntity } from '../entities.ts';
import { showToast } from '../toast.ts';
import { errorDialog } from './dialogs.ts';
import { _ } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import Template from './projekt-form-dialog.blp?template';

/** Anredeform in the order of the template: unset falls through to the contract, then to `du`. */
const FORMALITIES = [null, 'du', 'sie'] as const;

export class BhProjektFormDialog extends Adw.PreferencesDialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhProjektFormDialog',
                Template,
                InternalChildren: [
                    'name_row',
                    'customer',
                    'domains',
                    'greeting',
                    'first_name',
                    'formality',
                    'mail_template',
                    'notes',
                    'save_button',
                ],
            },
            this,
        );
    }

    declare private _name_row: Adw.EntryRow;
    declare private _customer: Adw.ComboRow;
    declare private _domains: Adw.EntryRow;
    declare private _greeting: Adw.EntryRow;
    declare private _first_name: Adw.EntryRow;
    declare private _formality: Adw.ComboRow;
    declare private _mail_template: Adw.ComboRow;
    declare private _notes: Adw.EntryRow;
    declare private _save_button: Adw.ButtonRow;

    private entity!: AppEntity;
    private existing: Project | null = null;
    private onSaved: (() => void) | null = null;
    /** The contacts offered as customer, in combo order. */
    private customers: Contact[] = [];
    private templates: MailTemplate[] = [];

    openOver(
        parent: Gtk.Widget,
        entity: AppEntity,
        contacts: Contact[],
        existing: Project | null,
        onSaved: () => void,
    ): void {
        this.entity = entity;
        this.existing = existing;
        this.onSaved = onSaved;
        // Customers, plus the project's current contact even when it is no longer flagged as one —
        // otherwise opening the form would silently re-point the project at the first customer.
        this.customers = contacts
            .filter((c) => c.isCustomer || c.id === existing?.contactId)
            .sort((a, b) => contactDisplayName(a).localeCompare(contactDisplayName(b), 'de'));
        this.templates = loadInvoicing(entity).mailTemplates;
        this.set_title(existing ? _('Edit project') : _('New project'));
        this.fill(existing);
        this.present(parent);
    }

    private fill(p: Project | null): void {
        this._name_row.set_text(p?.name ?? '');
        this._customer.set_model(Gtk.StringList.new(this.customers.map((c) => contactDisplayName(c))));
        this._customer.set_selected(
            Math.max(
                0,
                this.customers.findIndex((c) => c.id === p?.contactId),
            ),
        );
        if (this.customers.length === 0) {
            this._customer.set_subtitle(_('Create a customer under Contacts first'));
            this._customer.set_sensitive(false);
        }
        this._domains.set_text((p?.domains ?? []).join(', '));
        this._greeting.set_text(p?.contactPerson?.greeting ?? '');
        this._first_name.set_text(p?.contactPerson?.firstName ?? '');
        this._formality.set_selected(Math.max(0, FORMALITIES.indexOf(p?.contactPerson?.formality ?? null)));
        this._mail_template.set_model(
            Gtk.StringList.new([_('as the entity’s default'), ...this.templates.map((t) => t.name)]),
        );
        this._mail_template.set_selected(Math.max(0, this.templates.findIndex((t) => t.id === p?.mailTemplateId) + 1));
        this._mail_template.set_sensitive(this.templates.length > 0);
        this._notes.set_text(p?.notes ?? '');
    }

    private async _onSave(): Promise<void> {
        const text = (row: Adw.EntryRow): string => row.get_text()?.trim() ?? '';
        const customer = this.customers[this._customer.get_selected()];
        if (!text(this._name_row)) return void (await this.fail(_('The project name is missing.')));
        if (!customer) return void (await this.fail(_('Please pick a customer.')));
        const contactPerson = {
            greeting: text(this._greeting) || null,
            firstName: text(this._first_name) || null,
            formality: FORMALITIES[this._formality.get_selected()] ?? null,
        };
        const common = {
            name: text(this._name_row),
            contactId: customer.id,
            domains: text(this._domains).split(','),
            contactPerson,
            notes: text(this._notes) || null,
            mailTemplateId: this.templates[this._mail_template.get_selected() - 1]?.id ?? null,
        };
        this._save_button.set_sensitive(false);
        this._save_button.set_title(_('Saving …'));
        try {
            if (this.existing) await updateProject(this.entity.id, this.existing.id, common);
            else await addProject(this.entity.id, common);
            this.close();
            showToast(this.existing ? _('Project updated') : _('Project created'));
            this.onSaved?.();
        } catch (err) {
            this._save_button.set_sensitive(true);
            this._save_button.set_title(_('Save'));
            await this.fail(errorText(err));
        }
    }

    private fail(message: string): Promise<void> {
        return errorDialog(this, _('Saving failed'), message);
    }
}
