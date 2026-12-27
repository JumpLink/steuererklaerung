/**
 * <BhAddAccountDialog> — gets bookings into the app: from a file, from Qonto or from a bank over FinTS.
 *
 * First where they come from, then what that needs, then whose account it is. Nothing is written before the
 * last page is confirmed, so going back anywhere leaves everything as it was. The last page is part of adding
 * an account, not a chore for later: an account of nobody is in no figure.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { connectionAccountPattern } from '../../../core/accounts/connections.ts';
import { _ } from '../i18n.ts';
import { navigateTo } from '../nav.ts';
import { mayRun } from '../../../core/config/abilities.ts';
import { reads } from '../read/index.ts';
import { phoneDialogScroller, phoneSizeDialog } from '../widgets/responsive.ts';
import { BhKontoDateiPage } from './konto-datei-page.ts';
import { BhKontoFintsPage } from './konto-fints-page.ts';
import Template from './konto-hinzufuegen-dialog.blp?template';
import { BhKontoQontoPage } from './konto-qonto-page.ts';
import type { AddAccountHost, PendingAccount } from './konto-quelle.ts';
import { BhKontoZuordnenPage } from './konto-zuordnen-page.ts';

/** Report the outcome; the caller toasts it and refreshes the account list. */
export type AddAccountResult = (message: string, changed: boolean) => void;

export class BhAddAccountDialog extends Adw.Dialog implements AddAccountHost {
    static {
        GObject.registerClass(
            { GTypeName: 'BhAddAccountDialog', Template, InternalChildren: ['nav', 'scroller', 'qonto', 'fints'] },
            this,
        );
    }

    declare private _nav: Adw.NavigationView;
    declare private _scroller: Gtk.ScrolledWindow;
    declare private _qonto: Adw.ActionRow;
    declare private _fints: Adw.ActionRow;

    constructor(
        private readonly done: AddAccountResult,
        readonly narrowSource: Gtk.Widget,
    ) {
        super();
        phoneSizeDialog(this, 600, narrowSource);
        phoneDialogScroller(this._scroller, narrowSource);
        this._qonto.set_visible(mayRun('connect_qonto'));
        this._fints.set_visible(mayRun('connect_fints'));
    }

    /** Dev hook behind `STEUER_APP_ADD_ACCOUNT`; `assign` shows the last page for a made-up connection. */
    openPage(page: string): void {
        if (page === 'file') this._onFile();
        else if (page === 'qonto') this._onQonto();
        else if (page === 'fints') this._onFints();
        else if (page === 'assign')
            void this.next({
                label: 'FinTS · Musterbank',
                pattern: connectionAccountPattern('fints', 'Musterbank'),
                commit: () => Promise.reject(new Error(_('Preview only — nothing was saved.'))),
            });
    }

    async next(pending: PendingAccount): Promise<boolean> {
        // A second press while the answer is on its way would open the page twice.
        this._nav.set_sensitive(false);
        try {
            const targets = await reads.accountTargets(pending.pattern);
            // Without a workspace a connection still has its page: there the button is that writes it.
            if (!targets && !pending.pattern) return false;
            this._nav.push(new BhKontoZuordnenPage(this, pending, targets));
            return true;
        } finally {
            this._nav.set_sensitive(true);
        }
    }

    finish(message: string): void {
        this.done(message, true);
        this.close();
    }

    openSettings(): void {
        navigateTo(this, 'settings');
        this.close();
    }

    private _onFile(): void {
        this._nav.push(new BhKontoDateiPage(this));
    }

    private _onQonto(): void {
        this._nav.push(new BhKontoQontoPage(this));
    }

    private _onFints(): void {
        this._nav.push(new BhKontoFintsPage(this));
    }
}
