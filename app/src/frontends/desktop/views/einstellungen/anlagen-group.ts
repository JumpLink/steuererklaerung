/** <BhAnlagenGroup> — Einstellungen: the Anlageverzeichnis behind the Anlage AVEÜR. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { newAnlage, saveAnlageverzeichnis } from '../../data/anlagen.ts';
import type { ElsterConfig, ElsterAnlagegut } from '../../data/settings.ts';
import type { AppEntity } from '../../entities.ts';
import '../../widgets/glossary-help.ts';
import type { BhGlossaryHelp } from '../../widgets/glossary-help.ts';
import Template from './anlagen-group.blp?template';
import { PostenListe } from './posten-liste.ts';
import type { SettingsHost } from './settings-host.ts';
import { BhAnlagegutRow } from './anlagegut-row.ts';

export class BhAnlagenGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhAnlagenGroup',
                Template,
                InternalChildren: ['help', 'add'],
            },
            this,
        );
    }

    declare private _help: BhGlossaryHelp;
    declare private _add: Adw.ButtonRow;

    private readonly list: PostenListe<ElsterAnlagegut>;

    constructor(settings: SettingsHost, entity: AppEntity, elster: ElsterConfig) {
        super();
        this._help.explain('afa');
        this.list = new PostenListe(
            this,
            this._add,
            () => new BhAnlagegutRow(),
            (next) => settings.saveWith(() => saveAnlageverzeichnis(entity, next), { clearCache: true }),
        );
        this.list.fill(elster.adjustments?.anlageverzeichnis ?? []);
    }

    private _onAdd(): void {
        this.list.addNew(newAnlage());
    }
}
