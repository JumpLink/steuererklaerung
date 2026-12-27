/** <BhSteuerFormularRow> — one form of the return with its main figures and its check sheet. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { WizardFormPreview } from '../../../core/actions/elster/wizard.ts';
import type { AppEntity } from '../entities.ts';
import { _ } from '../i18n.ts';
import { savePruefblatt } from './pruefblatt.ts';
import Template from './steuer-formular-row.blp?template';

export class BhSteuerFormularRow extends Adw.ActionRow {
    static {
        GObject.registerClass(
            { GTypeName: 'BhSteuerFormularRow', Template, InternalChildren: ['save', 'blocked'] },
            this,
        );
    }

    declare private _save: Gtk.Button;
    declare private _blocked: Gtk.Label;

    constructor(
        private readonly form: WizardFormPreview,
        private readonly entity: AppEntity,
        private readonly year: number,
    ) {
        super();
        const { title, figures, canExport, blockedReason } = form;
        this.set_title(title);
        this.set_subtitle(figures.map(({ label, value }) => `${label}: ${value}`).join(' · '));
        this._save.set_visible(canExport);
        this._blocked.set_visible(!canExport && Boolean(blockedReason));
        this._blocked.set_label(blockedReason ?? '');
    }

    private _onSave(): void {
        void savePruefblatt(this, this.form, this.entity, this.year, _('PDF not available'));
    }
}
