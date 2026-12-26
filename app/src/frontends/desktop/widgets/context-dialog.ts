/**
 * <BhContextDialog> — the phone's context sheet — the entity and year switchers, one tap from every content header.
 *
 * On a phone the sidebar that normally holds `BhEntitySwitcher` and `BhYearSwitcher` is a page
 * away (`docs/app/mobile-layout.md` → "A context button in every content header"). The header's
 * context button opens this `Adw.Dialog` instead, which is a bottom sheet at that width.
 *
 * The sidebar's two widgets are NOT reparented: they are template children of the window and a
 * reparent would leave the sidebar with a hole the moment the window grows past the breakpoint.
 * A fresh pair is built per opening and fed the window's current state, which is all the switchers
 * ever hold — so there is no second copy of any switching logic, only a second view of it.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import Template from './context-dialog.blp?template';
import type { BhEntitySwitcher, EntityManageAction, EntitySwitcherItem } from './entity-switcher.ts';
import type { BhYearSwitcher } from './year-switcher.ts';
// The template makes these.
import './entity-switcher.ts';
import './year-switcher.ts';

/** What the switchers show — the window's `workspace` / `currentEntity` / `currentYear`, flattened. */
export interface ContextState {
    entities: EntitySwitcherItem[];
    entityId: string;
    years: number[];
    year: number;
}

/** The window's own handlers, so a choice here lands exactly where a choice in the sidebar does. */
export interface ContextHandlers {
    onEntity: (id: string) => void;
    onYear: (year: number) => void;
    onManage: (action: EntityManageAction, id: string) => void;
}

export class BhContextDialog extends Adw.Dialog {
    static {
        GObject.registerClass({ GTypeName: 'BhContextDialog', Template, InternalChildren: ['entity', 'year'] }, this);
    }

    declare private _entity: BhEntitySwitcher;
    declare private _year: BhYearSwitcher;

    constructor(state: ContextState, handlers: ContextHandlers) {
        super();
        // Closing first, then acting: the choice reloads the whole window, and a sheet left open over
        // that would show the old state for as long as it takes.
        this._entity.onChanged = (id) => {
            this.close();
            handlers.onEntity(id);
        };
        this._entity.onManage = (action, id) => {
            this.close();
            handlers.onManage(action, id);
        };
        this._year.onChanged = (value) => {
            this.close();
            handlers.onYear(value);
        };
        this._entity.setEntities(state.entities, state.entityId);
        this._year.setYears(state.years, state.year);
    }
}
