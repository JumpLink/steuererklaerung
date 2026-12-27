/** <BhKontoQontoPage> — bookings through the Qonto API. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { errorText } from '../error-text.ts';
import { _ } from '../i18n.ts';
import { phoneDialogScroller } from '../widgets/responsive.ts';
import Template from './konto-qonto-page.blp?template';
import { type AddAccountHost, qontoConnection } from './konto-quelle.ts';
import { revealBanner } from './util.ts';

export class BhKontoQontoPage extends Adw.NavigationPage {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhKontoQontoPage',
                Template,
                InternalChildren: ['scroller', 'login', 'secret', 'environment', 'banner'],
            },
            this,
        );
    }

    declare private _scroller: Gtk.ScrolledWindow;
    declare private _login: Adw.EntryRow;
    declare private _secret: Adw.PasswordEntryRow;
    declare private _environment: Adw.ComboRow;
    declare private _banner: Adw.Banner;

    constructor(private readonly host: AddAccountHost) {
        super();
        phoneDialogScroller(this._scroller, host.narrowSource);
    }

    private _onSettings(): void {
        this.host.openSettings();
    }

    private _onNext(): void {
        const login = this._login.get_text().trim();
        const secretKey = this._secret.get_text().trim();
        if (!login || !secretKey) return revealBanner(this._banner, _('Login and secret key are required.'));
        const env = this._environment.get_selected() === 1 ? 'staging' : 'production';
        void this.host
            .next(qontoConnection({ login, secretKey, env }))
            .catch((err: unknown) => revealBanner(this._banner, errorText(err)));
    }
}
