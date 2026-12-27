/** <BhEntityListe> — what the entity card opens: the entities, and what can be done with them. */

import type Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { mayRun } from '../../../core/config/abilities.ts';
import { BhEntityRow } from './entity-row.ts';
import Template from './entity-liste.blp?template';

export interface EntitySwitcherItem {
    id: string;
    name: string;
    /** Role line under the name, e.g. "Unternehmen" / "Privat". */
    sub: string;
}

/** Registry actions offered under the entity list. */
export type EntityManageAction = 'create' | 'rename' | 'remove';

export interface EntityChoices {
    onChosen(id: string): void;
    /** Null where there is no manifest to manage; the actions are not offered then. */
    onManage: ((action: EntityManageAction) => void) | null;
}

export class BhEntityListe extends Gtk.Box {
    static {
        GObject.registerClass(
            { GTypeName: 'BhEntityListe', Template, InternalChildren: ['entities', 'separator', 'actions', 'create'] },
            this,
        );
    }

    declare private _entities: Gtk.ListBox;
    declare private _separator: Gtk.Separator;
    declare private _actions: Gtk.ListBox;
    declare private _create: Adw.ActionRow;

    constructor(
        items: readonly EntitySwitcherItem[],
        currentId: string,
        private readonly choices: EntityChoices,
    ) {
        super();
        for (const item of items) {
            const row = new BhEntityRow(item, item.id === currentId);
            row.connect('activated', () => choices.onChosen(item.id));
            this._entities.append(row);
        }
        this._separator.set_visible(choices.onManage !== null);
        this._actions.set_visible(choices.onManage !== null);
        this._create.set_visible(mayRun('apply_entity_setup'));
    }

    private _onCreate(): void {
        this.choices.onManage?.('create');
    }

    private _onRename(): void {
        this.choices.onManage?.('rename');
    }

    private _onRemove(): void {
        this.choices.onManage?.('remove');
    }
}
