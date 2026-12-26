/** <BhTextRow> — a line and what belongs to it, as plain text whatever characters they hold. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import Template from './text-row.blp?template';

export class BhTextRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhTextRow', Template }, this);
    }

    constructor(title: string, subtitle = '') {
        super();
        this.set_title(title);
        this.set_subtitle(subtitle);
    }
}
