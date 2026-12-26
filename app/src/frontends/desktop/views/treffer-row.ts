/**
 * <BhTrefferRow> — one transaction a rule would take, marked at first. `onToggled` tells when a person
 * makes it an exception of the rule or takes that back.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { _, fmt } from '../i18n.ts';
import Template from './treffer-row.blp?template';
import { markup } from './util.ts';

export class BhTrefferRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhTrefferRow', Template, InternalChildren: ['check'] }, this);
    }

    declare private _check: Gtk.CheckButton;

    constructor(
        line: string,
        subtitle: string,
        private readonly onToggled: (included: boolean) => void,
    ) {
        super();
        this.set_title(markup(line));
        this.set_subtitle(markup(subtitle));
        this._check.set_tooltip_text(fmt(_('Include: {line}'), { line }));
    }

    private _onToggled(): void {
        this.onToggled(this._check.get_active());
    }
}
