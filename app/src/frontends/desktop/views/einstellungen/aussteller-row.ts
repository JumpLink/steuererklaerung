/**
 * <BhAusstellerRow> — who issues an invoice the app writes itself. § 14 UStG asks for the name, the address
 * and the Steuernummer or USt-IdNr; the § 19 switch decides whether the invoice shows VAT at all.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import type { IssuerConfig } from '../../data/settings.ts';
import Template from './aussteller-row.blp?template';

export class BhAusstellerRow extends Adw.ExpanderRow {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhAusstellerRow',
                Template,
                InternalChildren: [
                    'issuer_name',
                    'signature',
                    'address',
                    'zip',
                    'city',
                    'country_code',
                    'email',
                    'phone',
                    'website',
                    'tax_number',
                    'vat_id',
                    'bank_name',
                    'account_holder',
                    'bank_iban',
                    'bic',
                    'small_business',
                ],
            },
            this,
        );
    }

    declare private _issuer_name: Adw.EntryRow;
    declare private _signature: Adw.EntryRow;
    declare private _address: Adw.EntryRow;
    declare private _zip: Adw.EntryRow;
    declare private _city: Adw.EntryRow;
    declare private _country_code: Adw.EntryRow;
    declare private _email: Adw.EntryRow;
    declare private _phone: Adw.EntryRow;
    declare private _website: Adw.EntryRow;
    declare private _tax_number: Adw.EntryRow;
    declare private _vat_id: Adw.EntryRow;
    declare private _bank_name: Adw.EntryRow;
    declare private _account_holder: Adw.EntryRow;
    declare private _bank_iban: Adw.EntryRow;
    declare private _bic: Adw.EntryRow;
    declare private _small_business: Adw.SwitchRow;

    /** Set it after `value`: filling the switch counts as a change. */
    onChanged: (() => void) | null = null;

    /** Everything on screen; the save drops the empty fields, so clearing one removes it. */
    get value(): IssuerConfig {
        return {
            name: this._issuer_name.get_text(),
            signature: this._signature.get_text(),
            address: this._address.get_text(),
            zip: this._zip.get_text(),
            city: this._city.get_text(),
            countryCode: this._country_code.get_text(),
            email: this._email.get_text(),
            phone: this._phone.get_text(),
            website: this._website.get_text(),
            taxNumber: this._tax_number.get_text(),
            vatId: this._vat_id.get_text(),
            kleinunternehmer: this._small_business.get_active(),
            bank: {
                iban: this._bank_iban.get_text(),
                bic: this._bic.get_text(),
                bankName: this._bank_name.get_text(),
                accountHolder: this._account_holder.get_text(),
            },
        };
    }

    set value(issuer: IssuerConfig | null) {
        this._issuer_name.set_text(issuer?.name ?? '');
        this._signature.set_text(issuer?.signature ?? '');
        this._address.set_text(issuer?.address ?? '');
        this._zip.set_text(issuer?.zip ?? '');
        this._city.set_text(issuer?.city ?? '');
        this._country_code.set_text(issuer?.countryCode ?? '');
        this._email.set_text(issuer?.email ?? '');
        this._phone.set_text(issuer?.phone ?? '');
        this._website.set_text(issuer?.website ?? '');
        this._tax_number.set_text(issuer?.taxNumber ?? '');
        this._vat_id.set_text(issuer?.vatId ?? '');
        this._bank_name.set_text(issuer?.bank?.bankName ?? '');
        this._account_holder.set_text(issuer?.bank?.accountHolder ?? '');
        this._bank_iban.set_text(issuer?.bank?.iban ?? '');
        this._bic.set_text(issuer?.bank?.bic ?? '');
        this._small_business.set_active(issuer?.kleinunternehmer ?? false);
    }

    private _onChanged(): void {
        this.onChanged?.();
    }
}
