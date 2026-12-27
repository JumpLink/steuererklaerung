/** <BhEstThemaRow> — one topic of the income tax return, with its entries below it. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { EstThemeCard } from '../../../core/actions/elster/est.ts';
import { fmtDe } from '../../../core/lib/money.ts';
import { BhAmountRow } from './amount-row.ts';
import Template from './est-thema-row.blp?template';

const STATUS: Record<EstThemeCard['status'], { icon: string; css: string }> = {
    done: { icon: 'object-select-symbolic', css: 'success' },
    open: { icon: 'dialog-warning-symbolic', css: 'warning' },
    na: { icon: 'radio-symbolic', css: 'dim-label' },
};

export class BhEstThemaRow extends Adw.ExpanderRow {
    static {
        GObject.registerClass(
            { GTypeName: 'BhEstThemaRow', Template, InternalChildren: ['icon', 'amount', 'impact'] },
            this,
        );
    }

    declare private _icon: Gtk.Image;
    declare private _amount: Gtk.Label;
    declare private _impact: Gtk.Label;

    constructor({ title, hint, status, amount, impact, items }: EstThemeCard) {
        super();
        this.set_title(title);
        this.set_subtitle(hint);
        this._icon.set_from_icon_name(STATUS[status].icon);
        this._icon.add_css_class(STATUS[status].css);
        this._amount.set_label(`${fmtDe(amount)} €`);
        this._impact.set_visible(impact !== 0);
        this._impact.set_label(`${impact >= 0 ? '+' : '−'}${fmtDe(Math.abs(impact))} €`);
        this._impact.set_css_classes(['numeric', impact >= 0 ? 'success' : 'error']);
        for (const { label, value } of items)
            this.add_row(new BhAmountRow().fill({ title: label }, value, 'dim-label'));
    }
}
