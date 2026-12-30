/** <BhBelegSucheDialog> — find a document in the archive and pick it; the pick closes the dialog. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { deDate } from '../../../core/lib/format.ts';
import type { DmsDocument } from '../../../core/presenters/belege.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { reads } from '../read/index.ts';
import { phoneSizeDialog } from '../widgets/responsive.ts';
import Template from './beleg-suche-dialog.blp?template';
import { BhBelegTrefferRow } from './beleg-treffer-row.ts';
import { GroupRows } from './util.ts';

/** More hits than this do not help anybody choose. */
const MAX_HITS = 12;

export class BhBelegSucheDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhBelegSucheDialog',
                Template,
                InternalChildren: ['hits', 'search', 'no_hit', 'failed'],
            },
            this,
        );
    }

    declare private _hits: Adw.PreferencesGroup;
    declare private _search: Adw.EntryRow;
    declare private _no_hit: Adw.ActionRow;
    declare private _failed: Adw.ActionRow;
    private readonly listed: GroupRows;
    /** An answer to an older text never overwrites a newer one. */
    private asked = 0;

    constructor(
        private readonly entityId: string,
        private readonly picked: (document: { id: string; title: string }) => void,
    ) {
        super();
        this.listed = new GroupRows(this._hits);
    }

    /** `narrowSource` is a widget of the window: `parent` is itself in a dialog. */
    openOver(parent: Gtk.Widget, narrowSource: Gtk.Widget): void {
        phoneSizeDialog(this, 480, narrowSource);
        this.present(parent);
        this._search.grab_focus();
    }

    private async _onSearch(): Promise<void> {
        const query = (this._search.get_text() ?? '').trim();
        const turn = ++this.asked;
        this.list([]);
        if (query.length < 2) return; // one character matches nearly everything
        try {
            const found = await reads.archiveDocuments(this.entityId, query);
            if (turn !== this.asked) return;
            this.list(found);
            this._no_hit.set_visible(found.length === 0);
        } catch (err) {
            if (turn !== this.asked) return;
            this._failed.set_subtitle(errorText(err));
            this._failed.set_visible(true);
        }
    }

    private list(documents: readonly DmsDocument[]): void {
        this._no_hit.set_visible(false);
        this._failed.set_visible(false);
        this.listed.fill(documents.slice(0, MAX_HITS).map((d) => this.hit(d)));
    }

    private hit(d: DmsDocument): BhBelegTrefferRow {
        const title = d.title?.trim() || fmt(_('Receipt #{id}'), { id: d.id });
        const row = new BhBelegTrefferRow({
            title,
            subtitle: [d.correspondent, d.created ? deDate(d.created) : null].filter(Boolean).join('  ·  '),
            amount: d.gross ?? d.net,
        });
        row.connect('activated', () => {
            this.close();
            this.picked({ id: d.id, title });
        });
        return row;
    }
}
