/** <BhUstGroup> — Einstellungen: how and when the business files its VAT. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { saveFlags, saveUste, type ElsterConfig } from '../../data/settings.ts';
import type { AppEntity } from '../../entities.ts';
import '../../widgets/glossary-help.ts';
import type { BhGlossaryHelp } from '../../widgets/glossary-help.ts';
import { Formular } from './formular.ts';
import Template from './ust-group.blp?template';
import type { SettingsHost } from './settings-host.ts';

export class BhUstGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhUstGroup',
                Template,
                InternalChildren: [
                    'help',
                    'prepaid',
                    'basis',
                    'test_mode',
                    'extension',
                    'released',
                    'extension_months',
                ],
            },
            this,
        );
    }

    declare private _help: BhGlossaryHelp;
    declare private _prepaid: Adw.SpinRow;
    declare private _basis: Adw.ComboRow;
    declare private _test_mode: Adw.SwitchRow;
    declare private _extension: Adw.SwitchRow;
    declare private _released: Adw.SwitchRow;
    declare private _extension_months: Adw.SpinRow;

    constructor(settings: SettingsHost, entity: AppEntity, elster: ElsterConfig) {
        super();
        this._help.explain('ust-zahllast');
        const form = new Formular(settings);
        form.number(this._prepaid, elster.uste?.prepaid_vat, (v) => saveUste(entity, { prepaid_vat: v }));
        form.choice(this._basis, elster.taxation_basis === 'soll' ? 1 : 0, (i) =>
            saveFlags(entity, { taxation_basis: i === 1 ? 'soll' : 'ist' }),
        );
        form.toggle(this._test_mode, elster.test_mode, (on) => saveFlags(entity, { test_mode: on }));
        form.toggle(this._extension, elster.ust_dauerfristverlaengerung, (on) =>
            saveFlags(entity, { ust_dauerfristverlaengerung: on }),
        );
        form.toggle(this._released, elster.ust_va_befreit ?? false, (on) => saveFlags(entity, { ust_va_befreit: on }));
        form.number(this._extension_months, elster.deadline_extension_months, (v) =>
            saveFlags(entity, { deadline_extension_months: Math.round(v) }),
        );
    }
}
