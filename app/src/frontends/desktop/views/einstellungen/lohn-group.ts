/** <BhLohnGroup> — Einstellungen: the Lohnsteuerbescheinigung of one year, and the income from a business. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { estJahr, saveEstJahr, type EstConfig, type EstJahr } from '../../data/settings.ts';
import type { AppEntity } from '../../entities.ts';
import { _, fmt } from '../../i18n.ts';
import { BhGemeldeteDatenDialog } from '../gemeldete-daten-dialog.ts';
import { Formular } from './formular.ts';
import Template from './lohn-group.blp?template';
import type { SettingsHost } from './settings-host.ts';

export class BhLohnGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhLohnGroup',
                Template,
                InternalChildren: [
                    'gross',
                    'tax_class',
                    'wage_tax',
                    'solidarity',
                    'church_tax',
                    'prepayments',
                    'profit',
                    'profit_source',
                    'business',
                ],
            },
            this,
        );
    }

    declare private _gross: Adw.SpinRow;
    declare private _tax_class: Adw.ComboRow;
    declare private _wage_tax: Adw.SpinRow;
    declare private _solidarity: Adw.SpinRow;
    declare private _church_tax: Adw.SpinRow;
    declare private _prepayments: Adw.SpinRow;
    declare private _profit: Adw.SpinRow;
    declare private _profit_source: Adw.EntryRow;
    declare private _business: Adw.EntryRow;

    constructor(
        private readonly settings: SettingsHost,
        private readonly entity: AppEntity,
        est: EstConfig,
        private readonly year: number,
    ) {
        super();
        this.set_title(fmt(_('Lohnsteuerbescheinigung {year}'), { year }));
        const jahr = estJahr(est, year);
        const form = new Formular(settings);
        const write = (patch: Partial<EstJahr>) => saveEstJahr(entity, year, patch);
        form.number(this._gross, jahr?.bruttoarbeitslohn, (v) => write({ bruttoarbeitslohn: v }));
        // Mandatory in the XML as soon as there is a figure above them: the Steuerklasse for the Lohn line,
        // the name for the business. ERiC rejects both when missing.
        form.choice(this._tax_class, jahr?.steuerklasse ?? 0, (i) => write({ steuerklasse: i || undefined }));
        form.number(this._wage_tax, jahr?.lohnsteuer, (v) => write({ lohnsteuer: v }));
        form.number(this._solidarity, jahr?.soli, (v) => write({ soli: v }));
        form.number(this._church_tax, jahr?.kirchensteuer, (v) => write({ kirchensteuer: v }));
        form.number(this._prepayments, jahr?.est_vorauszahlung, (v) => write({ est_vorauszahlung: v }));
        form.number(this._profit, jahr?.einkuenfte_gewerbe, (v) => write({ einkuenfte_gewerbe: v }));
        form.text(this._profit_source, jahr?.einkuenfte_gewerbe_quelle, (t) =>
            write({ einkuenfte_gewerbe_quelle: t || undefined }),
        );
        // STEUER_APP_REPORTED=1 (dev/testing hook): the dialog with the reported data.
        const wanted = process.env.STEUER_APP_REPORTED;
        delete process.env.STEUER_APP_REPORTED;
        if (wanted) this._onReported();
        form.text(this._business, jahr?.gewerbe_bezeichnung, (t) => write({ gewerbe_bezeichnung: t || undefined }));
    }

    private _onReported(): void {
        const { settings, entity, year } = this;
        void BhGemeldeteDatenDialog.open(this, entity.id, year, (patch) =>
            settings.saveWith(() => saveEstJahr(entity, year, patch), { reload: true }),
        );
    }
}
