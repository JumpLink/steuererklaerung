/** <BhHinweisKarte> — one finding as a card: what it is, what it means and what can be done about it. */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import type { YearHinweis } from '../../../core/presenters/hinweise.ts';
import Template from './hinweis-karte.blp';

const ICON: Record<YearHinweis['level'], { icon: string; css: string }> = {
    warnung: { icon: 'dialog-warning-symbolic', css: 'warning' },
    tipp: { icon: 'starred-symbolic', css: 'accent' },
    info: { icon: 'dialog-information-symbolic', css: 'dim-label' },
};

export class BhHinweisKarte extends Gtk.Box {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhHinweisKarte',
                Template,
                InternalChildren: ['body', 'icon', 'title', 'reference', 'text'],
            },
            this,
        );
    }

    declare private _body: Gtk.Box;
    declare private _icon: Gtk.Image;
    declare private _title: Gtk.Label;
    declare private _reference: Gtk.Label;
    declare private _text: Gtk.Label;

    /** @param details what stands below the text: the bookings it is about and the actions. */
    constructor(hinweis: YearHinweis, details: Gtk.Widget | null) {
        super();
        const { icon, css } = ICON[hinweis.level];
        this._icon.set_from_icon_name(icon);
        this._icon.add_css_class(css);
        this._title.set_label(hinweis.title);
        this._reference.set_visible(Boolean(hinweis.ref));
        this._reference.set_label(hinweis.ref ?? '');
        this._text.set_label(hinweis.text);
        if (details) this._body.append(details);
    }
}
