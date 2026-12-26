/**
 * <BhKontaktFormDialog> — create / edit a contact (party), the native counterpart to the web
 * add/edit flow in <bh-kontakte-view>. An Adw.PreferencesDialog with a Stammdaten group
 * (Anzeigename/Firma, Vorname, Nachname, E-Mail, USt-IdNr. + an "Art" combo) and a Rollen group
 * (Kunde / Lieferant switches). Writes go through the data layer's `saveContact` (store only, no
 * network); `open(parent, entity, existing|null, onSaved)` mirrors rechnung-form-dialog so the view
 * can refresh on save. Fields the form does not expose (taxId/iban/address/…) are omitted from the
 * input so upsertContact preserves them on edit — an imported Qonto contact keeps its address.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { type Contact, type ContactInput, saveContact } from '../data/contacts.ts';
import type { AppEntity } from '../entities.ts';
import { errorDialog } from './dialogs.ts';
import { showToast } from '../toast.ts';
import { _ } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import Template from './kontakt-form-dialog.blp?template';

/** Contact kinds in the order of the template; the combo's selected index maps back to these. */
const KINDS: ContactInput['kind'][] = ['company', 'individual', 'freelancer', 'organization'];

export class BhKontaktFormDialog extends Adw.PreferencesDialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhKontaktFormDialog',
                Template,
                InternalChildren: [
                    'name_row',
                    'first_name',
                    'last_name',
                    'email',
                    'vat_number',
                    'kind',
                    'customer',
                    'supplier',
                    'save_button',
                ],
            },
            this,
        );
    }

    declare private _name_row: Adw.EntryRow;
    declare private _first_name: Adw.EntryRow;
    declare private _last_name: Adw.EntryRow;
    declare private _email: Adw.EntryRow;
    declare private _vat_number: Adw.EntryRow;
    declare private _kind: Adw.ComboRow;
    declare private _customer: Adw.SwitchRow;
    declare private _supplier: Adw.SwitchRow;
    declare private _save_button: Adw.ButtonRow;

    private entity!: AppEntity;
    /** The contact being edited (null → create); its non-form fields survive a save. */
    private existing: Contact | null = null;
    private onSaved: (() => void) | null = null;

    openOver(parent: Gtk.Widget, entity: AppEntity, existing: Contact | null, onSaved: () => void): void {
        this.entity = entity;
        this.existing = existing;
        this.onSaved = onSaved;
        this.set_title(existing ? _('Edit contact') : _('New contact'));
        this._name_row.set_text(existing?.name ?? '');
        this._first_name.set_text(existing?.firstName ?? '');
        this._last_name.set_text(existing?.lastName ?? '');
        this._email.set_text(existing?.email ?? '');
        this._vat_number.set_text(existing?.vatNumber ?? '');
        this._kind.set_selected(Math.max(0, KINDS.indexOf(existing?.kind ?? 'company')));
        this._customer.set_active(existing?.isCustomer ?? false);
        this._supplier.set_active(existing?.isSupplier ?? false);
        this.present(parent);
    }

    private async _onSave(): Promise<void> {
        const text = (row: Adw.EntryRow): string => row.get_text()?.trim() ?? '';
        // Only the 8 form fields go in; the rest are omitted so upsertContact preserves them on edit.
        const input: ContactInput = {
            entityId: this.entity.id,
            ...(this.existing ? { id: this.existing.id } : {}),
            kind: KINDS[this._kind.get_selected()] ?? 'company',
            name: text(this._name_row),
            firstName: text(this._first_name),
            lastName: text(this._last_name),
            email: text(this._email),
            vatNumber: text(this._vat_number),
            isCustomer: this._customer.get_active(),
            isSupplier: this._supplier.get_active(),
        };
        this._save_button.set_sensitive(false);
        this._save_button.set_title(_('Saving …'));
        try {
            await saveContact(input);
            this.close();
            showToast(this.existing ? _('Contact updated') : _('Contact created'));
            this.onSaved?.();
        } catch (err) {
            this._save_button.set_sensitive(true);
            this._save_button.set_title(_('Save'));
            await errorDialog(this, _('Saving failed'), errorText(err));
        }
    }
}
