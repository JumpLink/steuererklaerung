/**
 * <BhAssistentVorschlag> — a suggested entry for the tax return. The write happens ONLY when the person
 * presses "Apply", never by the model.
 */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import type { EstIntakeProposal } from '../../core/actions/elster/est-intake-topics.ts';
import Template from './assistent-vorschlag.blp?template';
import { _, fmt } from './i18n.ts';

export class BhAssistentVorschlag extends Gtk.Box {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhAssistentVorschlag',
                Template,
                InternalChildren: ['heading', 'outcome', 'hints', 'apply_button'],
            },
            this,
        );
    }

    declare private _heading: Gtk.Label;
    declare private _outcome: Gtk.Label;
    declare private _hints: Gtk.Label;
    declare private _apply_button: Gtk.Button;

    /** @param apply writes the entry; resolves with whether that worked. */
    constructor(
        { titel, vorschau }: EstIntakeProposal,
        private readonly apply: () => Promise<boolean>,
    ) {
        super();
        this._heading.set_label(fmt(_('Suggestion · {title}'), { title: titel }));
        this._outcome.set_label(vorschau.ergebnis);
        this._hints.set_label(vorschau.hinweise.map((hint) => `• ${hint}`).join('\n'));
        this._hints.set_visible(vorschau.hinweise.length > 0);
    }

    private async _onApply(): Promise<void> {
        if (!(await this.apply())) return;
        this._apply_button.set_sensitive(false);
        this._apply_button.set_label(_('Applied ✓'));
    }
}
