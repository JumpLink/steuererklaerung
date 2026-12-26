/** <BhInfoRow> — something to know about the list it stands in: a line, and what it means. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import Template from './info-row.blp';
import { markup } from './util.ts';

export class BhInfoRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhInfoRow', Template }, this);
    }

    constructor(line: string, subtitle: string) {
        super();
        this.set_title(markup(line));
        this.set_subtitle(markup(subtitle));
    }
}
