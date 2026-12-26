/** <BhRueckzahlungRow> — a double payment that was not paid back yet, and how to say that it was. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import Template from './rueckzahlung-row.blp?template';

export class BhRueckzahlungRow extends Adw.ExpanderRow {
    static {
        GObject.registerClass({ GTypeName: 'BhRueckzahlungRow', Template }, this);
    }

    constructor(
        words: { title: string; sub: string },
        private readonly settle: { link(): void; elsewhere(): void },
    ) {
        super();
        this.set_title(words.title);
        this.set_subtitle(words.sub);
    }

    private _onLink(): void {
        this.settle.link();
    }

    private _onElsewhere(): void {
        this.settle.elsewhere();
    }
}
