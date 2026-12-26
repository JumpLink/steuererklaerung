/** <BhAnschreibenRow> — a default cover letter: several lines, so it is stored with a button and not while typing. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import Template from './anschreiben-row.blp?template';

export class BhAnschreibenRow extends Adw.ExpanderRow {
    static {
        GObject.registerClass({ GTypeName: 'BhAnschreibenRow', Template, InternalChildren: ['buffer'] }, this);
    }

    declare private _buffer: Gtk.TextBuffer;

    onApply: (() => void) | null = null;

    get value(): string {
        return this._buffer.get_text(this._buffer.get_start_iter(), this._buffer.get_end_iter(), false);
    }

    set value(text: string | null | undefined) {
        this._buffer.set_text(text ?? '', -1);
    }

    private _onApply(): void {
        this.onApply?.();
    }
}
