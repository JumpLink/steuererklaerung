/** <BhLieferantenregelGroup> — one supplier → category rule, with the bookings it leaves out. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import type { ElsterKlassifizierungRegel } from '../../../../core/actions/classification-rules.ts';
import { _n, fmt } from '../../i18n.ts';
import Template from './lieferantenregel-group.blp?template';
import type { RegelEintrag } from './regeln-dialog.ts';

export class BhLieferantenregelGroup extends Adw.PreferencesGroup implements RegelEintrag<ElsterKlassifizierungRegel> {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhLieferantenregelGroup',
                Template,
                InternalChildren: ['pattern', 'category', 'exceptions'],
            },
            this,
        );
    }

    declare private _pattern: Adw.EntryRow;
    declare private _category: Adw.EntryRow;
    declare private _exceptions: Adw.ActionRow;

    // The bookings deselected in „Regel aus Auswahl" — kept on save, and removable here, so the
    // exception list is never a field only a text editor can reach.
    private ausnahmen: string[] = [];

    get value(): ElsterKlassifizierungRegel {
        return {
            muster: this._pattern.get_text() ?? '',
            kategorie: this._category.get_text() ?? '',
            ...(this.ausnahmen.length ? { ausnahmen: this.ausnahmen } : {}),
        };
    }

    set value(rule: ElsterKlassifizierungRegel) {
        this._pattern.set_text(rule.muster);
        this._category.set_text(rule.kategorie);
        this.ausnahmen = [...(rule.ausnahmen ?? [])];
        const count = this.ausnahmen.length;
        // markup-ok: numbers / catalogue text only
        this._exceptions.set_title(fmt(_n('{count} exception', '{count} exceptions', count), { count }));
        this._exceptions.set_visible(count > 0);
    }

    focusStart(): void {
        this._pattern.grab_focus();
    }

    private _onClearExceptions(): void {
        this.ausnahmen = [];
        this._exceptions.set_visible(false);
    }

    private _onRemove(): void {
        this._pattern.set_text('');
        this._category.set_text('');
        this.set_visible(false);
    }
}
