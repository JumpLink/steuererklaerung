/** <BhBetroffenRow> — one booking, invoice or receipt a hint is about; it opens that. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { HinweisBetroffen } from '../../../core/elster/hinweise.ts';
import Template from './betroffen-row.blp?template';

const icon = ({ art }: HinweisBetroffen): string => {
    if (art === 'rechnung') return 'document-send-symbolic';
    return art === 'beleg' ? 'text-x-generic-symbolic' : 'view-list-symbolic';
};

export class BhBetroffenRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhBetroffenRow', Template, InternalChildren: ['kind'] }, this);
    }

    declare private _kind: Gtk.Image;

    constructor(affected: HinweisBetroffen, open: () => void) {
        super();
        this.set_title(affected.zeile);
        this._kind.set_from_icon_name(icon(affected));
        this.connect('activated', open);
    }
}
