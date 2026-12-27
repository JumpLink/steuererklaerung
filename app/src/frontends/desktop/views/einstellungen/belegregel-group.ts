/**
 * <BhBelegregelGroup> — one Dokumentregel: pattern, sender, document type, category and direction.
 * Unlike a booking rule, removing one is harmless for filed years: the values already sit on the
 * receipts it filled; only future receipts are no longer covered.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import type { DokumentRegel } from '../../../../core/dokumentregeln/regeln.ts';
import Template from './belegregel-group.blp?template';
import type { RegelEintrag } from './regeln-dialog.ts';

/** The directions in the order of the template. */
const RICHTUNGEN: ReadonlyArray<DokumentRegel['richtung']> = [undefined, 'incoming', 'outgoing'];

const text = (row: Adw.EntryRow): string | undefined => row.get_text()?.trim() || undefined;

export class BhBelegregelGroup extends Adw.PreferencesGroup implements RegelEintrag<DokumentRegel> {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhBelegregelGroup',
                Template,
                InternalChildren: ['pattern', 'correspondent', 'document_type', 'category', 'direction'],
            },
            this,
        );
    }

    declare private _pattern: Adw.EntryRow;
    declare private _correspondent: Adw.EntryRow;
    declare private _document_type: Adw.EntryRow;
    declare private _category: Adw.EntryRow;
    declare private _direction: Adw.ComboRow;

    private ausnahmen: string[] = [];

    get value(): DokumentRegel {
        return {
            muster: this._pattern.get_text() ?? '',
            korrespondent: text(this._correspondent),
            dokumenttyp: text(this._document_type),
            kategorie: text(this._category),
            richtung: RICHTUNGEN[this._direction.get_selected()],
            ausnahmen: this.ausnahmen,
        };
    }

    set value(rule: DokumentRegel) {
        this._pattern.set_text(rule.muster);
        this._correspondent.set_text(rule.korrespondent ?? '');
        this._document_type.set_text(rule.dokumenttyp ?? '');
        this._category.set_text(rule.kategorie ?? '');
        this._direction.set_selected(Math.max(0, RICHTUNGEN.indexOf(rule.richtung)));
        this.ausnahmen = [...(rule.ausnahmen ?? [])];
    }

    focusStart(): void {
        this._pattern.grab_focus();
    }

    private _onRemove(): void {
        this._pattern.set_text('');
        this.set_visible(false);
    }
}
