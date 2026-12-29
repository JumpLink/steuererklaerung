/** <BhDmsGroup> — Einstellungen: where the receipts of an entity are kept, the built-in DMS or Paperless. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { can } from '../../../../core/config/abilities.ts';
import { runAction } from '../../../../core/commands/catalog/run.ts';
import { saveDms, type EntityDmsView } from '../../data/settings.ts';
import type { AppEntity } from '../../entities.ts';
import { errorText } from '../../error-text.ts';
import { _, _n, fmt } from '../../i18n.ts';
import '../../widgets/unencrypted-row.ts';
import type { BhUnencryptedRow } from '../../widgets/unencrypted-row.ts';
import Template from './dms-group.blp?template';
import { Formular } from './formular.ts';
import type { SettingsHost } from './settings-host.ts';

const PAPERLESS = 1;

export class BhDmsGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhDmsGroup',
                Template,
                InternalChildren: ['kind', 'url', 'unencrypted', 'token', 'setup', 'setup_button'],
            },
            this,
        );
    }

    declare private _kind: Adw.ComboRow;
    declare private _url: Adw.EntryRow;
    declare private _unencrypted: BhUnencryptedRow;
    declare private _token: Adw.PasswordEntryRow;
    declare private _setup: Adw.ActionRow;
    declare private _setup_button: Gtk.Button;

    constructor(
        private readonly settings: SettingsHost,
        private readonly entity: AppEntity,
        dms: EntityDmsView,
    ) {
        super();
        const form = new Formular(settings, false);
        const save = () => this.write();
        form.choice(this._kind, dms.type === 'paperless' ? PAPERLESS : 0, save);
        form.text(this._url, dms.paperlessUrl, save);
        form.text(this._token, '', save);
        if (dms.hasToken) this._token.set_title(_('Paperless token (stored — leave empty to keep)'));
        this._onKind();
        if (!can('credentials')) this.closeAccess(dms);
    }

    /** A browser may choose the store, but not where a stored token goes. */
    private closeAccess({ paperlessUrl, hasToken }: EntityDmsView): void {
        this._url.set_sensitive(false);
        if (!hasToken && paperlessUrl === null) return;
        this._kind.set_sensitive(false);
        this._kind.set_subtitle(_('The access to Paperless can only be changed in the app itself.'));
    }

    private async write(): Promise<void> {
        const token = this._token.get_text().trim();
        await saveDms(this.entity, {
            type: this._kind.get_selected() === PAPERLESS ? 'paperless' : 'builtin',
            paperlessUrl: this._url.get_text().trim() || undefined,
            paperlessToken: token || undefined,
        });
        // An empty field keeps the stored token, so the typed one is not sent again with the next change.
        if (token) this._token.set_text('');
    }

    private _onKind(): void {
        const paperless = this._kind.get_selected() === PAPERLESS;
        for (const row of [this._url, this._setup]) row.set_visible(paperless);
        this._token.set_visible(paperless && can('credentials'));
        this._onUrl();
    }

    private _onUrl(): void {
        this._unencrypted.judge(this._kind.get_selected() === PAPERLESS ? this._url.get_text() : null);
    }

    /**
     * Without the document types and custom fields registered in Paperless, the receipt pipeline and the
     * USt-VA both refuse to run. The action skips what is there already, so asking twice creates nothing twice.
     */
    private _onSetup(): void {
        this._setup_button.set_sensitive(false);
        this._setup_button.set_label(_('Setting up …'));
        runAction('setup_paperless_fields', {}, { origin: 'desktop' })
            .then((answer) => {
                const result = answer as { updated: boolean; lines: string[] };
                const created = result.lines.filter((line) => line.startsWith('Created')).length;
                const done = _n(
                    'Paperless set up: {n} field created.',
                    'Paperless set up: {n} fields created.',
                    created,
                );
                this.settings.banner(
                    result.updated ? fmt(done, { n: created }) : _('Paperless was already fully set up.'),
                );
            })
            .catch((err: unknown) => {
                this.settings.banner(fmt(_('Setup failed: {error}'), { error: errorText(err) }));
            })
            .finally(() => {
                this._setup_button.set_sensitive(true);
                this._setup_button.set_label(_('Set up'));
            });
    }
}
