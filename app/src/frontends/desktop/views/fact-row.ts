/** <BhFactRow> — one fact with its name in the template; without a value it stays hidden. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import Template from './fact-row.blp?template';

export class BhFactRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhFactRow', Template }, this);
    }

    set value(value: string | null | undefined) {
        this.set_subtitle(value ?? '');
        this.set_visible(Boolean(value));
    }
}
