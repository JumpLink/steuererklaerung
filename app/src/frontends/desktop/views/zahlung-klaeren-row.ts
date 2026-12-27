/** <BhZahlungKlaerenRow> — a payment that may be one too many, and the three ways to settle that. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import Template from './zahlung-klaeren-row.blp?template';

export interface ZahlungKlaeren {
    double(): void;
    other(): void;
    fine(): void;
}

export class BhZahlungKlaerenRow extends Adw.ExpanderRow {
    static {
        GObject.registerClass({ GTypeName: 'BhZahlungKlaerenRow', Template }, this);
    }

    constructor(
        words: { title: string; sub: string },
        private readonly settle: ZahlungKlaeren,
    ) {
        super();
        this.set_title(words.title);
        this.set_subtitle(words.sub);
    }

    private _onDouble(): void {
        this.settle.double();
    }

    private _onOther(): void {
        this.settle.other();
    }

    private _onFine(): void {
        this.settle.fine();
    }
}
