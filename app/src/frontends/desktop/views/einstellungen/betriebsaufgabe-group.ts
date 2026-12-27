/**
 * <BhBetriebsaufgabeGroup> — Einstellungen: Aufgabedatum, Aufgabekosten and the gemeine Werte per asset.
 * They split the profit of the closing year into a laufender Gewinn and a §16/§34 Aufgabegewinn.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { mutateElster, type ElsterConfig } from '../../data/settings.ts';
import type { AppEntity } from '../../entities.ts';
import { _ } from '../../i18n.ts';
import '../../widgets/glossary-help.ts';
import type { BhGlossaryHelp } from '../../widgets/glossary-help.ts';
import { BhGemeinerWertRow, type GemeinerWert } from './gemeiner-wert-row.ts';
import { PostenListe } from './posten-liste.ts';
import { Formular } from './formular.ts';
import Template from './betriebsaufgabe-group.blp?template';
import type { SettingsHost } from './settings-host.ts';

export class BhBetriebsaufgabeGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhBetriebsaufgabeGroup',
                Template,
                InternalChildren: ['help', 'date', 'costs', 'add'],
            },
            this,
        );
    }

    declare private _help: BhGlossaryHelp;
    declare private _date: Adw.EntryRow;
    declare private _costs: Adw.SpinRow;
    declare private _add: Adw.ButtonRow;

    private readonly values: PostenListe<GemeinerWert>;

    constructor(
        private readonly settings: SettingsHost,
        private readonly entity: AppEntity,
        elster: ElsterConfig,
    ) {
        super();
        this._help.explain('aufgabe');
        const stored = elster.adjustments?.betriebsaufgabe;
        const form = new Formular(settings);
        this._date.set_text(stored?.datum ?? '');
        form.number(this._costs, stored?.aufgabekosten, (v) => this.write({ aufgabekosten: v }));
        this.values = new PostenListe(
            this,
            this._add,
            () => new BhGemeinerWertRow(),
            (gemeine_werte) => form.save(() => this.write({ gemeine_werte })),
        );
        this.values.fill(stored?.gemeine_werte ?? []);
    }

    /** Merge into `raw.adjustments.betriebsaufgabe`, leaving the other adjustment blocks alone. */
    private write(betriebsaufgabe: Record<string, unknown>): Promise<ElsterConfig> {
        return mutateElster(this.entity, { adjustments: { betriebsaufgabe } });
    }

    private _onDate(): void {
        if (this.settings.isFilling()) return;
        const datum = (this._date.get_text() ?? '').trim();
        if (datum && !/^\d{4}-\d{2}-\d{2}$/.test(datum)) {
            this.settings.banner(_('The cessation date must be YYYY-MM-DD, e.g. 2025-12-31.'));
            return;
        }
        this.settings.saveWith(() => this.write({ datum: datum || null }), { clearCache: true });
    }

    private _onAdd(): void {
        this.values.addNew({ anlagegut_id: '', gemeiner_wert: 0 });
    }
}
