/** <BhHinweisKarte> — one finding as a card: what it is, what it means and what can be done about it. */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import type { YearHinweis } from '../../../core/presenters/hinweise.ts';
import './hinweis-details.ts';
import type { BhHinweisDetails } from './hinweis-details.ts';
import type { HinweisKontext } from './hinweis-handlung.ts';
import Template from './hinweis-karte.blp?template';

const ICON: Record<YearHinweis['level'], { icon: string; css: string }> = {
    warnung: { icon: 'dialog-warning-symbolic', css: 'warning' },
    tipp: { icon: 'emblem-important-symbolic', css: 'accent' },
    info: { icon: 'dialog-information-symbolic', css: 'dim-label' },
};

export class BhHinweisKarte extends Gtk.Box {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhHinweisKarte',
                Template,
                InternalChildren: ['icon', 'title', 'reference', 'text', 'details'],
            },
            this,
        );
    }

    declare private _icon: Gtk.Image;
    declare private _title: Gtk.Label;
    declare private _reference: Gtk.Label;
    declare private _text: Gtk.Label;
    declare private _details: BhHinweisDetails;

    /** `parent` is the view the dialogs of an action open over. */
    constructor(hinweis: YearHinweis, parent: Gtk.Widget, context: HinweisKontext) {
        super();
        const { icon, css } = ICON[hinweis.level];
        this._icon.set_from_icon_name(icon);
        this._icon.add_css_class(css);
        this._title.set_label(hinweis.title);
        this._reference.set_visible(Boolean(hinweis.ref));
        this._reference.set_label(hinweis.ref ?? '');
        this._text.set_label(hinweis.text);
        this._details.fill(hinweis, parent, context);
    }
}
