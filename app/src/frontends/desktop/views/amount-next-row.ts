/** <BhAmountNextRow> — a line with an amount; where there is more behind it, it opens that. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import Template from './amount-next-row.blp?template';
import type { AmountAccent } from './amount-row.ts';

export interface AmountNextLine {
    title: string;
    subtitle?: string;
    /** Left out where no amount is known. */
    amount?: string;
    accent?: AmountAccent;
    open?: () => void;
}

export class BhAmountNextRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhAmountNextRow', Template, InternalChildren: ['amount', 'arrow'] }, this);
    }

    declare private _amount: Gtk.Label;
    declare private _arrow: Gtk.Image;
    private readonly open: (() => void) | undefined;

    constructor({ title, subtitle, amount, accent, open }: AmountNextLine) {
        super();
        this.open = open;
        this.set_title(title);
        this.set_subtitle(subtitle ?? '');
        this._amount.set_label(amount ?? '');
        this._amount.set_css_classes(['numeric', ...(accent ? [accent] : [])]);
        this._amount.set_visible(amount != null);
        this._arrow.set_visible(open != null);
        this.set_activatable(open != null);
    }

    private _onOpen(): void {
        this.open?.();
    }
}
