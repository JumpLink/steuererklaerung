/** <BhKontoZuordnenPage> — whose account it is, and the button that finally writes. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import type { AccountTargets } from '../../../core/presenters/konten.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { phoneDialogScroller } from '../widgets/responsive.ts';
import { type AddAccountHost, type PendingAccount, assignAccounts } from './konto-quelle.ts';
import Template from './konto-zuordnen-page.blp?template';
import { revealBanner } from './util.ts';

export class BhKontoZuordnenPage extends Adw.NavigationPage {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhKontoZuordnenPage',
                Template,
                InternalChildren: ['scroller', 'account', 'entity', 'banner'],
            },
            this,
        );
    }

    declare private _scroller: Gtk.ScrolledWindow;
    declare private _account: Adw.ActionRow;
    declare private _entity: Adw.ComboRow;
    declare private _banner: Adw.Banner;

    constructor(
        private readonly host: AddAccountHost,
        private readonly pending: PendingAccount,
        /** Null without a workspace. */
        private readonly targets: AccountTargets | null,
    ) {
        super();
        phoneDialogScroller(this._scroller, host.narrowSource);
        this._account.set_subtitle(pending.label);
        const { entities, owner } = targets ?? { entities: [], owner: null };
        this._entity.set_model(Gtk.StringList.new([_('Later'), ...entities.map((e) => e.name)]));
        const preselect = owner ? entities.findIndex((e) => e.id === owner.id) : 0;
        this._entity.set_selected(entities.length === 0 ? 0 : preselect + 1);
        if (owner) this._entity.set_subtitle(fmt(_('Currently: {entity}'), { entity: owner.name }));
    }

    private async _onNext(): Promise<void> {
        const target = this.targets?.entities[this._entity.get_selected() - 1];
        // Refuse before the write: a connection that is stored but may not be assigned is half an account.
        if (target?.refusal) return revealBanner(this._banner, target.refusal);
        try {
            const { message, keys } = await this.pending.commit();
            this.host.finish(target ? await assignAccounts(message, keys, target.id) : message);
        } catch (err) {
            revealBanner(this._banner, fmt(_('Adding failed: {error}'), { error: errorText(err) }));
        }
    }
}
