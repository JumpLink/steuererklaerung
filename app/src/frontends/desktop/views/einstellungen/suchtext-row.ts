/** <BhSuchtextRow> — one text of a list that is looked for in the payment reference. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import type { RegelEintrag } from './regeln-dialog.ts';
import Template from './suchtext-row.blp?template';

export class BhSuchtextRow extends Adw.EntryRow implements RegelEintrag<string> {
    static {
        GObject.registerClass({ GTypeName: 'BhSuchtextRow', Template }, this);
    }

    get value(): string {
        return this.get_text() ?? '';
    }

    set value(text: string) {
        this.set_text(text);
    }

    focusStart(): void {
        this.grab_focus();
    }

    private _onRemove(): void {
        this.set_text('');
        this.set_visible(false);
    }
}
