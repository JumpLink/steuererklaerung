/** <BhNextRow> — a row that leads somewhere: a line, what belongs to it, and an arrow. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import Template from './next-row.blp';
import { markup } from './util.ts';

export class BhNextRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhNextRow', Template }, this);
    }

    constructor(line = '', subtitle = '') {
        super();
        this.set_title(markup(line));
        this.set_subtitle(markup(subtitle));
    }
}
