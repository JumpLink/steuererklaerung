/** <BhAenderungRow> — a change on its way to the main device; one that was not taken can be discarded. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { PendingChange } from '../../../../core/vault/index.ts';
import { canDiscard, changeText, changeTitle } from '../../device-text.ts';
import { relativeTime } from '../../sync-controller.ts';
import Template from './aenderung-row.blp?template';

export class BhAenderungRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhAenderungRow', Template, InternalChildren: ['discard'] }, this);
    }

    declare private _discard: Gtk.Button;

    constructor(
        change: PendingChange,
        private readonly discard: () => void,
    ) {
        super();
        const when = change.createdAt ? `${relativeTime(Date.parse(change.createdAt))} · ` : '';
        this.set_title(changeTitle(change));
        this.set_subtitle(when + changeText(change));
        this._discard.set_visible(canDiscard(change));
    }

    private _onDiscard(): void {
        this.discard();
    }
}
