/** <BhEditionBadge> — an edition of the app: its name as a pill, the sentence that explains it underneath. */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import type { EditionBadge } from '../../core/lib/edition-badges.ts';
import Template from './edition-badge.blp?template';

export class BhEditionBadge extends Gtk.Box {
    static {
        GObject.registerClass({ GTypeName: 'BhEditionBadge', Template, InternalChildren: ['pill', 'detail'] }, this);
    }

    declare private _pill: Gtk.Label;
    declare private _detail: Gtk.Label;

    constructor({ title, detail }: EditionBadge) {
        super();
        this._pill.set_label(title);
        this._detail.set_label(detail);
    }
}
