/** <BhBearbeitenRow> — a setting that is edited in a dialog of its own: what is set, and "Edit". */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { markup } from '../util.ts';
import Template from './bearbeiten-row.blp?template';

export class BhBearbeitenRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhBearbeitenRow', Template }, this);
    }

    private edit: () => void = () => {};

    fill(title: string, subtitle: string, edit: () => void): this {
        this.set_title(markup(title));
        this.set_subtitle(markup(subtitle));
        this.edit = edit;
        return this;
    }

    private _onEdit(): void {
        this.edit();
    }
}
