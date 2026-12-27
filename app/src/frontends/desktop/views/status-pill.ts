/** <BhStatusPill> — an icon and a word that say how something stands, at the end of a row. */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import Template from './status-pill.blp?template';

export type PillTone = 'success' | 'warning' | 'error';

const ICON: Record<PillTone, string> = {
    success: 'object-select-symbolic',
    warning: 'dialog-warning-symbolic',
    error: 'dialog-warning-symbolic',
};

export class BhStatusPill extends Gtk.Box {
    static {
        GObject.registerClass({ GTypeName: 'BhStatusPill', Template, InternalChildren: ['icon', 'word'] }, this);
    }

    declare private _icon: Gtk.Image;
    declare private _word: Gtk.Label;
    private tone: PillTone | null = null;

    say(tone: PillTone, word: string, icon: string = ICON[tone]): this {
        for (const part of [this._icon, this._word]) {
            if (this.tone) part.remove_css_class(this.tone);
            part.add_css_class(tone);
        }
        this.tone = tone;
        this._icon.set_from_icon_name(icon);
        this._word.set_label(word);
        return this;
    }
}
