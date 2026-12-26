/** <BhVorsorgeGroup> — Einstellungen: the insurance contributions of one year (Vorsorgeaufwendungen). */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { mergeEstJahr } from '../../data/est-jahr.ts';
import { estJahr, type EstConfig } from '../../data/settings.ts';
import type { AppEntity } from '../../entities.ts';
import { _, fmt } from '../../i18n.ts';
import { Formular } from './formular.ts';
import Template from './vorsorge-group.blp?template';
import type { SettingsHost } from './settings-host.ts';

export class BhVorsorgeGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhVorsorgeGroup',
                Template,
                InternalChildren: ['pension', 'pension_employer', 'health', 'care', 'unemployment', 'other', 'subsidy'],
            },
            this,
        );
    }

    declare private _pension: Adw.SpinRow;
    declare private _pension_employer: Adw.SpinRow;
    declare private _health: Adw.SpinRow;
    declare private _care: Adw.SpinRow;
    declare private _unemployment: Adw.SpinRow;
    declare private _other: Adw.SpinRow;
    declare private _subsidy: Adw.SwitchRow;

    constructor(settings: SettingsHost, entity: AppEntity, est: EstConfig, year: number) {
        super();
        this.set_title(fmt(_('Insurance contributions {year}'), { year }));
        const stored = estJahr(est, year)?.vorsorge;
        const form = new Formular(settings);
        const write = (patch: Record<string, unknown>) => mergeEstJahr(entity, year, 'vorsorge', patch);
        form.number(this._pension, stored?.rv_arbeitnehmer, (v) => write({ rv_arbeitnehmer: v }));
        form.number(this._pension_employer, stored?.rv_arbeitgeber_steuerfrei, (v) =>
            write({ rv_arbeitgeber_steuerfrei: v }),
        );
        form.number(this._health, stored?.kv_basis, (v) => write({ kv_basis: v }));
        form.number(this._care, stored?.pv_basis, (v) => write({ pv_basis: v }));
        form.number(this._unemployment, stored?.av_arbeitnehmer, (v) => write({ av_arbeitnehmer: v }));
        form.number(this._other, stored?.sonstige, (v) => write({ sonstige: v }));
        form.toggle(this._subsidy, stored?.ag_zuschuss ?? true, (on) => write({ ag_zuschuss: on }));
    }
}
