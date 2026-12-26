/**
 * <BhAbzuegeGroup> — Einstellungen: the deductions a person claims by ASSERTING them — no employer
 * sends a certificate for a donation, a Handwerker invoice or a school fee. Every one of them left at 0
 * is money the return does not ask for. The bounds are deliberately generous: a plausibility limit here
 * would be this program deciding what a person's medical bills are allowed to be.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { mergeEstJahr } from '../../data/est-jahr.ts';
import { estJahr, saveEstJahr, type EstConfig, type EstJahr } from '../../data/settings.ts';
import type { AppEntity } from '../../entities.ts';
import { _, fmt } from '../../i18n.ts';
import { Formular } from './formular.ts';
import Template from './abzuege-group.blp?template';
import type { SettingsHost } from './settings-host.ts';

export class BhAbzuegeGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhAbzuegeGroup',
                Template,
                InternalChildren: [
                    'church_tax_paid',
                    'donations',
                    'party',
                    'school_fees',
                    'childcare',
                    'medical',
                    'tradespeople',
                    'household',
                    'mini_job',
                    'benefits_received',
                    'benefits_repaid',
                ],
            },
            this,
        );
    }

    declare private _church_tax_paid: Adw.SpinRow;
    declare private _donations: Adw.SpinRow;
    declare private _party: Adw.SpinRow;
    declare private _school_fees: Adw.SpinRow;
    declare private _childcare: Adw.SpinRow;
    declare private _medical: Adw.SpinRow;
    declare private _tradespeople: Adw.SpinRow;
    declare private _household: Adw.SpinRow;
    declare private _mini_job: Adw.SpinRow;
    declare private _benefits_received: Adw.SpinRow;
    declare private _benefits_repaid: Adw.SpinRow;

    constructor(settings: SettingsHost, entity: AppEntity, est: EstConfig, year: number) {
        super();
        this.set_title(fmt(_('Special expenses and burdens {year}'), { year }));
        const jahr = estJahr(est, year);
        const form = new Formular(settings);
        const write = (patch: Partial<EstJahr>) => saveEstJahr(entity, year, patch);
        form.number(this._church_tax_paid, jahr?.gezahlte_kirchensteuer, (v) => write({ gezahlte_kirchensteuer: v }));
        form.number(this._donations, jahr?.spenden, (v) => write({ spenden: v }));
        form.number(this._party, jahr?.parteibeitrag, (v) => write({ parteibeitrag: v }));
        form.number(this._school_fees, jahr?.schulgeld, (v) => write({ schulgeld: v }));
        form.number(this._childcare, jahr?.kinderbetreuung, (v) => write({ kinderbetreuung: v }));
        form.number(this._medical, jahr?.krankheitskosten, (v) => write({ krankheitskosten: v }));

        const services = jahr?.par35a_manuell;
        const service = (patch: Record<string, number>) => mergeEstJahr(entity, year, 'par35a_manuell', patch);
        form.number(this._tradespeople, services?.handwerker, (v) => service({ handwerker: v }));
        form.number(this._household, services?.haushaltsnah, (v) => service({ haushaltsnah: v }));
        form.number(this._mini_job, services?.minijob, (v) => service({ minijob: v }));

        const benefits = jahr?.lohnersatz;
        const benefit = (patch: Record<string, number>) => mergeEstJahr(entity, year, 'lohnersatz', patch);
        form.number(this._benefits_received, benefits?.erhalten, (v) => benefit({ erhalten: v }));
        form.number(this._benefits_repaid, benefits?.zurueckgezahlt, (v) => benefit({ zurueckgezahlt: v }));
    }
}
