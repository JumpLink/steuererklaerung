/** <BhPrivatanteileGroup> — Einstellungen: the Privatanteile, which count as business income. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { mutateElster, type ElsterConfig, type ElsterPrivatanteil } from '../../data/settings.ts';
import type { AppEntity } from '../../entities.ts';
import '../../widgets/glossary-help.ts';
import type { BhGlossaryHelp } from '../../widgets/glossary-help.ts';
import Template from './privatanteile-group.blp?template';
import { PostenListe } from './posten-liste.ts';
import type { SettingsHost } from './settings-host.ts';
import { BhPrivatanteilRow } from './privatanteil-row.ts';

export class BhPrivatanteileGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhPrivatanteileGroup',
                Template,
                InternalChildren: ['help', 'add'],
            },
            this,
        );
    }

    declare private _help: BhGlossaryHelp;
    declare private _add: Adw.ButtonRow;

    private readonly list: PostenListe<ElsterPrivatanteil>;

    constructor(settings: SettingsHost, entity: AppEntity, elster: ElsterConfig) {
        super();
        this._help.explain('privatentnahme');
        this.list = new PostenListe(
            this,
            this._add,
            () => new BhPrivatanteilRow(),
            (next) =>
                settings.saveWith(() => mutateElster(entity, { adjustments: { privatanteile: next } }), {
                    clearCache: true,
                }),
        );
        this.list.fill(elster.adjustments?.privatanteile ?? []);
    }

    private _onAdd(): void {
        this.list.addNew({ bezeichnung: '', netto: 0, ust_satz: 0.19 });
    }
}
