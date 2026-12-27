/** <BhKontoKarte> — one connected account as a card, with its two actions: sync and disconnect. */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';
import type Adw from '@girs/adw-1';

import { eur } from '../../../core/lib/format.ts';
import type { ConnectionInfo } from '../../../core/presenters/konten.ts';
import { _, _p } from '../i18n.ts';
import { onNarrow } from '../widgets/narrow.ts';
import { TOUCH_TARGET } from '../widgets/phone-rules.ts';
import Template from './konto-karte.blp?template';
import { freshness, sourceLabel } from './konto-worte.ts';

export class BhKontoKarte extends Gtk.Box {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhKontoKarte',
                Template,
                InternalChildren: [
                    'avatar',
                    'source',
                    'owner',
                    'kind',
                    'synced',
                    'balance',
                    'menu',
                    'popover',
                    'actions',
                    'sync_button',
                    'spacer',
                    'disconnect_button',
                ],
            },
            this,
        );
    }

    declare private _avatar: Adw.Avatar;
    declare private _source: Gtk.Label;
    declare private _owner: Gtk.Label;
    declare private _kind: Gtk.Label;
    declare private _synced: Gtk.Label;
    declare private _balance: Gtk.Label;
    declare private _menu: Gtk.MenuButton;
    declare private _popover: Gtk.Popover;
    declare private _actions: Gtk.Box;
    declare private _sync_button: Gtk.Button;
    declare private _spacer: Gtk.Label;
    declare private _disconnect_button: Gtk.Button;

    constructor(
        account: ConnectionInfo,
        private readonly handlers: { sync(card: BhKontoKarte): void; disconnect(): void },
    ) {
        super();
        const { live, entityName, ref, net } = account;
        const label = sourceLabel(account);
        const owner = [entityName, ref].filter(Boolean).join(' · ');
        this._avatar.set_text(label);
        this._source.set_label(label);
        this._owner.set_label(owner);
        this._owner.set_visible(owner !== '');
        this._kind.set_label(live ? _p('account source', 'live') : _p('account source', 'File'));
        this._kind.add_css_class(live ? 'success' : 'dim-label');
        this._synced.set_label(freshness(account));
        this._balance.set_label(eur(net));
        this._sync_button.set_visible(live);
        this._spacer.set_visible(!live);
        onNarrow(this, (narrow) => {
            this._actions.set_visible(!(narrow && live));
            this._menu.set_visible(narrow && live);
            // A file has only this one action, so it stays a button, big enough for a thumb.
            const size = narrow && !live ? TOUCH_TARGET : -1;
            this._disconnect_button.set_size_request(size, size);
        });
    }

    /** While a sync runs it cannot be started again. */
    set syncing(on: boolean) {
        this._sync_button.set_sensitive(!on);
        this._sync_button.set_label(on ? _('Syncing …') : _('Sync'));
    }

    private _onSync(): void {
        this._popover.popdown();
        this.handlers.sync(this);
    }

    private _onDisconnect(): void {
        this._popover.popdown();
        this.handlers.disconnect();
    }
}
