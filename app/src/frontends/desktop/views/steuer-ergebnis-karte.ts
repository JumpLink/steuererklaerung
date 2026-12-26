/** <BhSteuerErgebnisKarte> — what the year comes to: the payment or the refund, and the figures behind it. */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import type { TaxReturnSummary } from '../../../core/actions/elster/wizard.ts';
import { fmtDe } from '../../../core/lib/money.ts';
import { BhKennzahlZeile } from './kennzahl-zeile.ts';
import Template from './steuer-ergebnis-karte.blp?template';
import { clearChildren } from './util.ts';

export class BhSteuerErgebnisKarte extends Gtk.Box {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhSteuerErgebnisKarte',
                Template,
                InternalChildren: ['caption', 'result', 'explanation', 'figures'],
            },
            this,
        );
    }

    declare private _caption: Gtk.Label;
    declare private _result: Gtk.Label;
    declare private _explanation: Gtk.Label;
    declare private _figures: Gtk.Box;

    fill({ primary, context, secondary }: TaxReturnSummary): void {
        this._caption.set_label(primary.label);
        this._result.set_label(`${fmtDe(primary.amount)} €`);
        this._result.set_css_classes(['title-1', 'numeric', primary.kind === 'payment' ? 'warning' : 'success']);
        this._explanation.set_label(context);
        clearChildren(this._figures);
        for (const { label, amount } of secondary)
            this._figures.append(new BhKennzahlZeile(label, `${fmtDe(amount)} €`));
    }
}
