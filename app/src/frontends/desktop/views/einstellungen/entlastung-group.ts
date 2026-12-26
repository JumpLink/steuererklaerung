/** <BhEntlastungGroup> — Einstellungen: the Entlastungsbetrag für Alleinerziehende (§24b) of one year. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { entlastungBetrag } from '../../../../core/actions/elster/est-intake-topics.ts';
import { mergeEstJahr } from '../../data/est-jahr.ts';
import { estJahr, type EstConfig } from '../../data/settings.ts';
import type { AppEntity } from '../../entities.ts';
import { _, fmt } from '../../i18n.ts';
import { markup } from '../util.ts';
import { Formular } from './formular.ts';
import Template from './entlastung-group.blp?template';
import type { SettingsHost } from './settings-host.ts';

export class BhEntlastungGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhEntlastungGroup',
                Template,
                InternalChildren: ['months', 'further_children', 'child', 'children', 'expected'],
            },
            this,
        );
    }

    declare private _months: Adw.SpinRow;
    declare private _further_children: Adw.SpinRow;
    declare private _child: Adw.ComboRow;
    declare private _children: Gtk.StringList;
    declare private _expected: Adw.ActionRow;

    constructor(settings: SettingsHost, entity: AppEntity, est: EstConfig, year: number) {
        super();
        this.set_title(fmt(_('Single-parent allowance (§24b) {year}'), { year }));
        const stored = estJahr(est, year)?.entlastung_alleinerziehende;
        const { kinder } = est;
        for (const k of kinder) this._children.append(k.idnr ? `${k.vorname} (${k.idnr})` : k.vorname);

        const form = new Formular(settings);
        const write = (patch: Record<string, unknown>) =>
            mergeEstJahr(entity, year, 'entlastung_alleinerziehende', patch);
        form.number(this._months, stored?.monate, (v) => write({ monate: Math.round(v) }));
        form.number(this._further_children, stored?.weitere_kinder, (v) => write({ weitere_kinder: Math.round(v) }));
        const kind = stored?.kind_idnr ? kinder.findIndex((k) => k.idnr === stored.kind_idnr) + 1 : 0;
        form.choice(this._child, kind, (i) => write({ kind_idnr: i > 0 ? kinder[i - 1]?.idnr : undefined }));
        this._onExpected();
    }

    /** Say what the figures come to; saving does not build the view anew. */
    private _onExpected(): void {
        const months = Math.round(this._months.get_value());
        const amount = entlastungBetrag(months, Math.round(this._further_children.get_value()));
        this._expected.set_subtitle(markup(`${amount} € (${months}/12)`));
    }
}
