/**
 * <BhAnlagegutErfassenDialog> — record an asset for the asset register.
 *
 * It appends to the list on disk ({@link appendAnlagegut}), which stays the one source for
 * `adjustments.anlageverzeichnis`, keeps the in-memory `entity.elster` in step and drops the cached EÜR,
 * so the tax views compute anew.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import type { AnlagegutVorbelegung } from '../../../core/elster/hinweise.ts';
import { newAnlage } from '../data/anlagen.ts';
import { appSession } from '../data/session.ts';
import { appendAnlagegut, type ElsterAnlagegut, type ElsterConfig } from '../data/settings.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';
import { _, _n, fmt } from '../i18n.ts';
import { showToast } from '../toast.ts';
import Template from './anlagegut-erfassen-dialog.blp?template';
import { errorDialog } from './dialogs.ts';

/** Round a money value to 2 decimals — stepping a SpinRow can accumulate float noise. */
const money2 = (value: number): number => Math.round(value * 100) / 100;

export class BhAnlagegutErfassenDialog extends Adw.PreferencesDialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhAnlagegutErfassenDialog',
                Template,
                InternalChildren: ['asset', 'designation', 'acquired', 'cost', 'life', 'book_value', 'kind', 'record'],
            },
            this,
        );
    }

    declare private _asset: Adw.PreferencesGroup;
    declare private _designation: Adw.EntryRow;
    declare private _acquired: Adw.EntryRow;
    declare private _cost: Adw.SpinRow;
    declare private _life: Adw.SpinRow;
    declare private _book_value: Adw.SpinRow;
    declare private _kind: Adw.ComboRow;
    declare private _record: Adw.ButtonRow;

    /**
     * `prefill` comes from an "asset?" hint: the fields start filled and the bookings that paid for it
     * are stored with the asset, so the hint knows that it is recorded.
     */
    constructor(
        private readonly entity: AppEntity,
        private readonly prefill: AnlagegutVorbelegung | null,
        private readonly onSaved: (updated: ElsterConfig) => void,
    ) {
        super();
        // An adjustment made by a template starts at 0, below its own lower bound, and the schema refuses that.
        this._life.set_value(1);
        if (!prefill) return;
        const n = prefill.buchungIds.length;
        // markup-ok: numbers / catalogue text only
        this._asset.set_description(
            fmt(
                _n(
                    'Prefilled from {n} booking — check the useful life and the designation.',
                    'Prefilled from {n} bookings — check the useful life and the designation.',
                    n,
                ),
                { n },
            ),
        );
        this._designation.set_text(prefill.bezeichnung);
        this._acquired.set_text(prefill.anschaffung);
        this._cost.set_value(prefill.ahk);
        this._book_value.set_value(prefill.ahk);
    }

    private _onRecord(): void {
        void this.save();
    }

    private async save(): Promise<void> {
        const bezeichnung = this._designation.get_text()?.trim() ?? '';
        if (!bezeichnung) {
            await errorDialog(this, _('Designation missing'), _('Please give the asset a designation.'));
            return;
        }
        // `newAnlage()` supplies a fresh id and the schema defaults the form does not ask for.
        const item: ElsterAnlagegut = {
            ...newAnlage(),
            bezeichnung,
            anschaffung: this._acquired.get_text()?.trim() ?? '',
            ahk: money2(this._cost.get_value()),
            nutzungsdauer_jahre: Math.round(this._life.get_value()),
            restbuchwert_anfang: money2(this._book_value.get_value()),
            art: this._kind.get_selected() === 1 ? 'gebaeude' : 'beweglich',
            ...(this.prefill?.buchungIds.length ? { buchung_ids: this.prefill.buchungIds } : {}),
        };
        this._record.set_sensitive(false);
        this._record.set_title(_('Recording …'));
        try {
            const updated = await appendAnlagegut(this.entity, item);
            this.entity.elster = updated;
            appSession().invalidate(this.entity.id);
            this.close();
            showToast(_('Asset recorded'));
            this.onSaved(updated);
        } catch (err) {
            this._record.set_sensitive(true);
            this._record.set_title(_('Record'));
            await errorDialog(this, _('Recording failed'), errorText(err));
        }
    }
}
