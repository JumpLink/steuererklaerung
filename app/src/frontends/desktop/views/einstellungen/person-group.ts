/** <BhPersonGroup> — Einstellungen: who files the private return (the E10 Hauptvordruck identity). */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { mutateEst, saveEstPerson, type EstConfig } from '../../data/settings.ts';
import type { AppEntity } from '../../entities.ts';
import { _ } from '../../i18n.ts';
import { Formular } from './formular.ts';
import Template from './person-group.blp?template';
import type { SettingsHost } from './settings-host.ts';

/** Church-tax rates (fraction) in the order of the template. */
const KIRCHENSTEUER = [0, 0.08, 0.09];

/** Amtliche Religionsschlüssel (`E0100402`) in the order of the template — codes nobody knows by heart. */
const RELIGIONEN = ['11', '02', '03', '04', '05', '06'];

export class BhPersonGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhPersonGroup',
                Template,
                InternalChildren: [
                    'full_name',
                    'tax_id',
                    'tax_number',
                    'tax_office',
                    'federal_state',
                    'occupation',
                    'phone',
                    'religion',
                    'assessment',
                    'files_own',
                    'children',
                    'church_tax',
                ],
            },
            this,
        );
    }

    declare private _full_name: Adw.EntryRow;
    declare private _tax_id: Adw.EntryRow;
    declare private _tax_number: Adw.EntryRow;
    declare private _tax_office: Adw.EntryRow;
    declare private _federal_state: Adw.EntryRow;
    declare private _occupation: Adw.EntryRow;
    declare private _phone: Adw.EntryRow;
    declare private _religion: Adw.ComboRow;
    declare private _assessment: Adw.ComboRow;
    declare private _files_own: Adw.SwitchRow;
    declare private _children: Adw.SpinRow;
    declare private _church_tax: Adw.ComboRow;

    constructor(
        private readonly settings: SettingsHost,
        private readonly entity: AppEntity,
        est: EstConfig,
    ) {
        super();
        const { person } = est;
        const form = new Formular(settings);
        const write = (patch: Partial<EstConfig['person']>) => saveEstPerson(entity, patch);
        form.text(this._full_name, person.name, (name) => write({ name }));
        this._tax_id.set_text(person.steuer_id ?? '');
        form.text(this._tax_number, person.steuernummer, (t) => write({ steuernummer: t || undefined }));
        form.text(this._tax_office, person.finanzamt, (t) => write({ finanzamt: t || undefined }));
        form.text(this._federal_state, person.bundesland, (t) => write({ bundesland: t || undefined }));
        form.text(this._occupation, person.beruf, (t) => write({ beruf: t || undefined }));
        form.text(this._phone, person.telefon, (t) => write({ telefon: t || undefined }));
        form.choice(this._religion, RELIGIONEN.indexOf(person.religion ?? '11'), (i) =>
            write({ religion: RELIGIONEN[i] ?? '11' }),
        );
        form.choice(this._assessment, est.veranlagung === 'splitting' ? 1 : 0, (i) =>
            mutateEst(entity, { veranlagung: i === 1 ? 'splitting' : 'einzel' }),
        );
        form.toggle(this._files_own, est.abgabe_extern === true, (on) => mutateEst(entity, { abgabe_extern: on }));
        form.number(this._children, person.kinder, (v) => write({ kinder: Math.round(v) }));
        form.choice(
            this._church_tax,
            KIRCHENSTEUER.findIndex((rate) => Math.abs(rate - person.kirchensteuersatz) < 1e-6),
            (i) => write({ kirchensteuersatz: KIRCHENSTEUER[i] ?? 0 }),
        );
    }

    /** The 11-digit Steuer-IdNr is checked before it is saved; blank clears it. Never logged (private data). */
    private _onTaxId(): void {
        if (this.settings.isFilling()) return;
        const steuer_id = (this._tax_id.get_text() ?? '').trim();
        if (steuer_id && !/^\d{11}$/.test(steuer_id)) {
            this.settings.banner(_('The Steuer-IdNr must have 11 digits.'));
            return;
        }
        this.settings.saveWith(() => saveEstPerson(this.entity, { steuer_id: steuer_id || undefined }), {
            clearCache: true,
        });
    }
}
