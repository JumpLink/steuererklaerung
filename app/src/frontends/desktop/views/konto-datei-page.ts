/** <BhKontoDateiPage> — bookings from a file the bank offers for download. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { detectFormat } from '../../../core/accounts/connections.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { phoneDialogScroller } from '../widgets/responsive.ts';
import type { ChosenFile } from './chosen-file.ts';
import { pickFile } from './datei-waehlen.ts';
import Template from './konto-datei-page.blp?template';
import { type AddAccountHost, ENRICH_ONLY, fileImport, formats } from './konto-quelle.ts';
import { revealBanner } from './util.ts';

export class BhKontoDateiPage extends Adw.NavigationPage {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhKontoDateiPage',
                Template,
                InternalChildren: ['scroller', 'file', 'format', 'full', 'banner'],
            },
            this,
        );
    }

    declare private _scroller: Gtk.ScrolledWindow;
    declare private _file: Adw.ActionRow;
    declare private _format: Adw.ComboRow;
    declare private _full: Adw.SwitchRow;
    declare private _banner: Adw.Banner;

    private file: ChosenFile | null = null;

    constructor(private readonly host: AddAccountHost) {
        super();
        phoneDialogScroller(this._scroller, host.narrowSource);
        this._format.set_model(Gtk.StringList.new([_('Detect automatically'), ...formats().map((f) => f.label)]));
        this._onFormat();
    }

    private _onFormat(): void {
        const chosen = formats()[this._format.get_selected() - 1];
        this._format.set_subtitle(chosen ? chosen.hint : _('From the file extension'));
    }

    private async _onChooseFile(): Promise<void> {
        const root = this.get_root() as Gtk.Window | null;
        if (!root) return;
        const file = await pickFile(root, _('Choose a statement or export'), {
            name: _('All supported'),
            suffixes: ['xml', 'csv', 'xls', 'xlsx'],
        });
        if (!file) return;
        this.file = file;
        this._file.set_subtitle(file.filename);
        this._banner.set_revealed(false);
    }

    private async _onNext(): Promise<void> {
        const { file } = this;
        if (!file) return revealBanner(this._banner, _('Please choose a file first.'));
        const { filename } = file;
        const format = formats()[this._format.get_selected() - 1]?.id ?? detectFormat(filename);
        // A .csv may come from PayPal or from Amazon: ask instead of importing the wrong shape.
        if (!format)
            return revealBanner(
                this._banner,
                fmt(_('Cannot tell the format of “{file}” — please choose one above.'), { file: filename }),
            );
        const pending = fileImport(file, format, this._full.get_active());
        try {
            if (!ENRICH_ONLY.has(format) && (await this.host.next(pending))) return;
            // Nothing to assign: this is the last page.
            this.host.finish((await pending.commit()).message);
        } catch (err) {
            revealBanner(this._banner, fmt(_('Import failed: {error}'), { error: errorText(err) }));
        }
    }
}
