/** <BhWerbungskostenGroup> — Einstellungen: the work-related expenses of one year (Werbungskosten). */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { mergeEstJahr } from '../../data/est-jahr.ts';
import { estJahr, type EstConfig } from '../../data/settings.ts';
import type { AppEntity } from '../../entities.ts';
import { _, _n, fmt } from '../../i18n.ts';
import { markup } from '../util.ts';
import { Formular } from './formular.ts';
import Template from './werbungskosten-group.blp?template';
import type { SettingsHost } from './settings-host.ts';

export class BhWerbungskostenGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhWerbungskostenGroup',
                Template,
                InternalChildren: ['home_office', 'other_workplace', 'further'],
            },
            this,
        );
    }

    declare private _home_office: Adw.SpinRow;
    declare private _other_workplace: Adw.SwitchRow;
    declare private _further: Adw.ActionRow;

    constructor(settings: SettingsHost, entity: AppEntity, est: EstConfig, year: number) {
        super();
        this.set_title(fmt(_('Work-related expenses {year}'), { year }));
        const stored = estJahr(est, year)?.werbungskosten;
        const form = new Formular(settings);
        const write = (patch: Record<string, unknown>) => mergeEstJahr(entity, year, 'werbungskosten', patch);
        form.number(this._home_office, stored?.homeoffice_tage, (v) => write({ homeoffice_tage: Math.round(v) }));
        form.toggle(this._other_workplace, stored?.homeoffice_anderer_arbeitsplatz ?? true, (on) =>
            write({ homeoffice_anderer_arbeitsplatz: on }),
        );
        // The items and the commute are shown, not edited here.
        const n = stored?.posten?.length ?? 0;
        const items = fmt(_n('{n} individual item', '{n} individual items', n), { n });
        const pendel = stored?.pendel
            ? fmt(_('{days} days × {km} km'), { days: stored.pendel.arbeitstage, km: stored.pendel.km_einfach })
            : _('not set');
        this._further.set_subtitle(markup(`${items} · ${fmt(_('Commuting allowance: {pendel}'), { pendel })}`));
    }
}
