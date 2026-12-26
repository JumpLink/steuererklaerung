/** <BhSonderbetriebsausgabenGroup> — Einstellungen: the expenses of individual partners. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { _ } from '../../i18n.ts';
import { mutateElster, type ElsterConfig, type ElsterSonderbetriebsausgabe } from '../../data/settings.ts';
import type { AppEntity } from '../../entities.ts';
import '../../widgets/glossary-help.ts';
import type { BhGlossaryHelp } from '../../widgets/glossary-help.ts';
import Template from './sonderbetriebsausgaben-group.blp?template';
import { PostenListe } from './posten-liste.ts';
import type { SettingsHost } from './settings-host.ts';
import { BhSonderbetriebsausgabeRow, type Partner } from './sonderbetriebsausgabe-row.ts';

export class BhSonderbetriebsausgabenGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhSonderbetriebsausgabenGroup',
                Template,
                InternalChildren: ['help', 'add'],
            },
            this,
        );
    }

    declare private _help: BhGlossaryHelp;
    declare private _add: Adw.ButtonRow;

    private readonly partners: readonly Partner[];
    private readonly list: PostenListe<ElsterSonderbetriebsausgabe>;

    constructor(settings: SettingsHost, entity: AppEntity, elster: ElsterConfig) {
        super();
        this._help.explain('sonderbetriebsausgaben');
        this.partners = elster.gesellschafter.map(({ id, name }) => ({ id, name }));
        if (!this.partners.length) {
            this._add.set_sensitive(false);
            this.set_description(
                _('Expenses of individual partners — create the partners in the configuration first.'),
            );
        }
        this.list = new PostenListe(
            this,
            this._add,
            () => new BhSonderbetriebsausgabeRow().offer(this.partners),
            (next) =>
                settings.saveWith(() => mutateElster(entity, { adjustments: { sonderbetriebsausgaben: next } }), {
                    clearCache: true,
                }),
        );
        this.list.fill(elster.adjustments?.sonderbetriebsausgaben ?? []);
    }

    private _onAdd(): void {
        this.list.addNew({ gesellschafter_id: this.partners[0]?.id ?? '', bezeichnung: '', betrag: 0 });
    }
}
