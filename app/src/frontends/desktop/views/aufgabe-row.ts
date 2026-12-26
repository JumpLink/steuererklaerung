/** <BhAufgabeRow> — one thing to do next, with the way to it where there is one. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { HomeTask } from '../../../core/elster/home.ts';
import Template from './aufgabe-row.blp?template';

/** The mark at the start says how urgent it is, in the same colours as the web interface. */
const TONE: Record<HomeTask['tone'], { icon: string; css: string }> = {
    warn: { icon: 'dialog-warning-symbolic', css: 'warning' },
    accent: { icon: 'emblem-important-symbolic', css: 'accent' },
    neutral: { icon: 'view-list-symbolic', css: 'dim-label' },
};

/** Where a task leads, and what the pointer is told about it. */
export interface AufgabeWeg {
    tooltip?: string;
    run: () => void;
}

export class BhAufgabeRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhAufgabeRow', Template, InternalChildren: ['tone', 'arrow'] }, this);
    }

    declare private _tone: Gtk.Image;
    declare private _arrow: Gtk.Image;

    constructor(task: HomeTask, way: AufgabeWeg | null) {
        super();
        this.set_title(task.title);
        this.set_subtitle(task.sub);
        const { icon, css } = TONE[task.tone] ?? TONE.neutral;
        this._tone.set_from_icon_name(icon);
        this._tone.add_css_class(css);
        if (!way) {
            this.remove(this._arrow);
            return;
        }
        this.set_activatable(true);
        if (way.tooltip) this.set_tooltip_text(way.tooltip);
        this.connect('activated', way.run);
    }
}
