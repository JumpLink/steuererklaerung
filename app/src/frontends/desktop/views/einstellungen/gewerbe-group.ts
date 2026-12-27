/**
 * <BhGewerbeGroup> — Einstellungen: Gemeinde, Hebesatz and the §8/§9 Hinzurechnungen/Kürzungen behind the
 * GewSt 1 A. The Hebesatz alone moves the Gewerbesteuer by the full ratio between two towns.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { mutateElster, type ElsterConfig } from '../../data/settings.ts';
import type { AppEntity } from '../../entities.ts';
import { _ } from '../../i18n.ts';
import '../../widgets/glossary-help.ts';
import type { BhGlossaryHelp } from '../../widgets/glossary-help.ts';
import { Formular } from './formular.ts';
import Template from './gewerbe-group.blp?template';
import type { SettingsHost } from './settings-host.ts';

export class BhGewerbeGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhGewerbeGroup',
                Template,
                InternalChildren: [
                    'help',
                    'municipality',
                    'municipality_key',
                    'rate',
                    'financing',
                    'dividends',
                    'loss_shares',
                    'other_additions',
                    'property',
                    'profit_shares',
                    'donations',
                    'other_reductions',
                ],
            },
            this,
        );
    }

    declare private _help: BhGlossaryHelp;
    declare private _municipality: Adw.EntryRow;
    declare private _municipality_key: Adw.EntryRow;
    declare private _rate: Adw.SpinRow;
    declare private _financing: Adw.SpinRow;
    declare private _dividends: Adw.SpinRow;
    declare private _loss_shares: Adw.SpinRow;
    declare private _other_additions: Adw.SpinRow;
    declare private _property: Adw.SpinRow;
    declare private _profit_shares: Adw.SpinRow;
    declare private _donations: Adw.SpinRow;
    declare private _other_reductions: Adw.SpinRow;

    constructor(
        private readonly settings: SettingsHost,
        private readonly entity: AppEntity,
        elster: ElsterConfig,
    ) {
        super();
        this._help.explain('gewerbesteuer');
        const { gewerbe } = elster;
        const form = new Formular(settings);
        form.text(this._municipality, gewerbe?.gemeinde, (gemeinde) => this.write({ gemeinde }));
        this._municipality_key.set_text(gewerbe?.ags ?? '');
        form.number(this._rate, gewerbe?.hebesatz, (v) => this.write({ hebesatz: Math.round(v) }));

        const added = gewerbe?.hinzurechnungen;
        const add = (patch: Record<string, number>) => this.write({ hinzurechnungen: patch });
        form.number(this._financing, added?.finanzierungsanteile, (v) => add({ finanzierungsanteile: v }));
        form.number(this._dividends, added?.streubesitzdividenden, (v) => add({ streubesitzdividenden: v }));
        form.number(this._loss_shares, added?.verlustanteile_pers_ges, (v) => add({ verlustanteile_pers_ges: v }));
        form.number(this._other_additions, added?.sonstige, (v) => add({ sonstige: v }));

        const reduced = gewerbe?.kuerzungen;
        const reduce = (patch: Record<string, number>) => this.write({ kuerzungen: patch });
        form.number(this._property, reduced?.grundbesitz, (v) => reduce({ grundbesitz: v }));
        form.number(this._profit_shares, reduced?.gewinnanteile_pers_ges, (v) => reduce({ gewinnanteile_pers_ges: v }));
        form.number(this._donations, reduced?.spenden, (v) => reduce({ spenden: v }));
        form.number(this._other_reductions, reduced?.sonstige, (v) => reduce({ sonstige: v }));
    }

    /** Merge into `raw.gewerbe`, creating the block if the manifest has none. */
    private write(gewerbe: Record<string, unknown>): Promise<ElsterConfig> {
        return mutateElster(this.entity, { gewerbe });
    }

    private _onKey(): void {
        if (this.settings.isFilling()) return;
        const ags = (this._municipality_key.get_text() ?? '').trim();
        if (ags && !/^\d{8}$/.test(ags)) {
            this.settings.banner(_('The AGS has 8 digits (e.g. 03459015). Leave it empty if it is not known.'));
            return;
        }
        this.settings.saveWith(() => this.write({ ags: ags || null }), { clearCache: true });
    }
}
