/** <BhNextRow> — a row that leads somewhere: a line, what belongs to it, and an arrow. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import Template from './next-row.blp?template';
import { markup } from './util.ts';

export class BhNextRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhNextRow', Template }, this);
    }

    /** Say where the row leads and what belongs to it. */
    fill(line: string, subtitle: string): this {
        this.set_title(markup(line));
        this.set_subtitle(markup(subtitle));
        return this;
    }
}
