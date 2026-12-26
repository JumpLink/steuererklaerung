/** <BhSerieKorrigierenDialog> — correct the interval or the amount that was detected for a recurring cost. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { abstandText, type SerienAbstand } from '../../../core/elster/laufende-kosten.ts';
import { eur } from '../../../core/lib/format.ts';
import type { LaufendeKosten } from '../../../core/presenters/laufende-kosten.ts';
import { _, fmt } from '../i18n.ts';
import Template from './serie-korrigieren-dialog.blp?template';

const ABSTAENDE: readonly SerienAbstand[] = ['monatlich', 'vierteljaehrlich', 'halbjaehrlich', 'jaehrlich'];

export interface SerieKorrektur {
    abstand: SerienAbstand;
    betrag: number;
}

export class BhSerieKorrigierenDialog extends Adw.AlertDialog {
    static {
        GObject.registerClass(
            { GTypeName: 'BhSerieKorrigierenDialog', Template, InternalChildren: ['interval', 'amount'] },
            this,
        );
    }

    declare private _interval: Adw.ComboRow;
    declare private _amount: Adw.SpinRow;

    constructor(private readonly serie: LaufendeKosten) {
        super();
        this.set_body(
            fmt(_('{name}: detected {interval}, last {amount}. The correction applies to the next expected payment.'), {
                name: serie.empfaenger,
                interval: abstandText(serie.erkannterAbstand),
                amount: eur(serie.letzterBetrag),
            }),
        );
        this._interval.set_model(Gtk.StringList.new(ABSTAENDE.map(abstandText)));
        this._interval.set_selected(ABSTAENDE.indexOf(serie.abstand));
        this._amount.set_value(serie.betrag);
    }

    /** What the person corrected, or null when they left it. */
    ask(parent: Gtk.Widget): Promise<SerieKorrektur | null> {
        return new Promise((resolve) => {
            this.choose(parent, null, (_source, result) => {
                if (this.choose_finish(result) !== 'confirm') return resolve(null);
                resolve({
                    abstand: ABSTAENDE[this._interval.get_selected()] ?? this.serie.abstand,
                    betrag: Math.round(this._amount.get_value() * 100) / 100,
                });
            });
        });
    }
}
