/**
 * <BhRegelnDialog> — edits a list of classification rules of one kind and hands the whole list back.
 * What a rule looks like is the entry's own template; a removed entry hands back an empty pattern,
 * which the core drops.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { markup } from '../util.ts';
import Template from './regeln-dialog.blp?template';

/** One rule on screen: a row of the list, or a group of its own when a rule has several fields. */
export interface RegelEintrag<T> extends Gtk.Widget {
    value: T;
    /** Put the cursor in the first field. */
    focusStart(): void;
}

export interface RegelnWords {
    title: string;
    description: string;
    /** The button that adds an empty entry. */
    add: string;
}

export class BhRegelnDialog<T> extends Adw.Dialog {
    static {
        GObject.registerClass(
            { GTypeName: 'BhRegelnDialog', Template, InternalChildren: ['page', 'list', 'add'] },
            this,
        );
    }

    declare private _page: Adw.PreferencesPage;
    declare private _list: Adw.PreferencesGroup;
    declare private _add: Gtk.Button;

    private readonly entries: Array<RegelEintrag<T>> = [];

    constructor(
        words: RegelnWords,
        values: readonly T[],
        private readonly create: () => RegelEintrag<T>,
        private readonly done: (next: T[]) => void,
    ) {
        super();
        this.set_title(words.title);
        this._list.set_description(markup(words.description));
        this._add.set_label(words.add);
        for (const value of values) this.addEntry().value = value;
        this.addEntry();
    }

    private addEntry(): RegelEintrag<T> {
        const entry = this.create();
        this.entries.push(entry);
        if (entry instanceof Adw.PreferencesGroup) this._page.add(entry);
        else this._list.add(entry);
        return entry;
    }

    private _onAdd(): void {
        this.addEntry().focusStart();
    }

    private _onSave(): void {
        this.done(this.entries.map((entry) => entry.value));
        this.close();
    }
}
