/** <BhRechnungsstellungGroup> — Einstellungen: who writes the invoices of an entity, and what stands on them. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { saveInvoicing, type EntityInvoicingView } from '../../data/settings.ts';
import type { AppEntity } from '../../entities.ts';
import './anschreiben-row.ts';
import type { BhAnschreibenRow } from './anschreiben-row.ts';
import './aussteller-row.ts';
import type { BhAusstellerRow } from './aussteller-row.ts';
import { Formular } from './formular.ts';
import Template from './rechnungsstellung-group.blp?template';
import type { SettingsHost } from './settings-host.ts';

const SELF = 1;

export class BhRechnungsstellungGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhRechnungsstellungGroup',
                Template,
                InternalChildren: [
                    'letter',
                    'letter_formal',
                    'provider',
                    'iban',
                    'payment_term',
                    'number_prefix',
                    'closing',
                    'closing_formal',
                    'issuer',
                ],
            },
            this,
        );
    }

    declare private _letter: BhAnschreibenRow;
    declare private _letter_formal: BhAnschreibenRow;
    declare private _provider: Adw.ComboRow;
    declare private _iban: Adw.EntryRow;
    declare private _payment_term: Adw.SpinRow;
    declare private _number_prefix: Adw.EntryRow;
    declare private _closing: Adw.EntryRow;
    declare private _closing_formal: Adw.EntryRow;
    declare private _issuer: BhAusstellerRow;

    constructor(
        settings: SettingsHost,
        private readonly entity: AppEntity,
        invoicing: EntityInvoicingView,
    ) {
        super();
        const form = new Formular(settings, false);
        // One change writes the whole block: a letter somebody typed and did not apply is stored with it.
        const write = () => this.write();
        this._letter.value = invoicing.defaultHeader;
        this._letter_formal.value = invoicing.defaultHeaderSie;
        this._issuer.value = invoicing.selfIssuer;
        for (const row of [this._letter, this._letter_formal]) row.onApply = () => form.save(write);
        this._issuer.onChanged = () => form.save(write);
        form.choice(this._provider, invoicing.type === 'self' ? SELF : 0, write);
        form.text(this._iban, invoicing.iban, write);
        form.number(this._payment_term, invoicing.paymentTermsDays ?? 14, write);
        form.text(this._number_prefix, invoicing.selfNumberPrefix, write);
        form.text(this._closing, invoicing.defaultClosing, write);
        form.text(this._closing_formal, invoicing.defaultClosingSie, write);
    }

    private write(): unknown {
        return saveInvoicing(this.entity, {
            type: this._provider.get_selected() === SELF ? 'self' : 'qonto',
            iban: this._iban.get_text().trim(),
            paymentTermsDays: Math.round(this._payment_term.get_value()),
            defaultHeader: this._letter.value,
            defaultClosing: this._closing.get_text().trim(),
            defaultHeaderSie: this._letter_formal.value,
            defaultClosingSie: this._closing_formal.get_text().trim(),
            selfNumberPrefix: this._number_prefix.get_text(),
            selfIssuer: this._issuer.value,
        });
    }
}
