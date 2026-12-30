/** <BhNachrichtDateiRow> — a document attached to a message, with the name the tax office reads. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { attachmentName } from '../../../core/elster/tax-office-message.ts';
import { _ } from '../i18n.ts';
import Template from './nachricht-datei-row.blp?template';

export class BhNachrichtDateiRow extends Adw.EntryRow {
    static {
        GObject.registerClass({ GTypeName: 'BhNachrichtDateiRow', Template }, this);
    }

    /** @param name as it was given before, or the title of the document. */
    constructor(
        readonly documentRef: string,
        name: string,
        private readonly removed: (row: BhNachrichtDateiRow) => void,
    ) {
        super();
        this.set_title(_('File name for the tax office'));
        this.set_text(attachmentName(name));
    }

    get file(): { documentRef: string; name: string } {
        return { documentRef: this.documentRef, name: (this.get_text() ?? '').trim() };
    }

    private _onRemove(): void {
        this.removed(this);
    }
}
