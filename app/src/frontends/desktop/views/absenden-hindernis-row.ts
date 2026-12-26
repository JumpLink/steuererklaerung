/** <BhAbsendenHindernisRow> — what keeps a return from being sent. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import Template from './absenden-hindernis-row.blp?template';

export class BhAbsendenHindernisRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhAbsendenHindernisRow', Template }, this);
    }

    constructor(reason: string) {
        super();
        this.set_title(reason);
    }
}
