/**
 * <BhBelegeMailGroup> — Einstellungen: the mail folder that the built-in DMS fetches receipts from.
 *
 * The account goes to the manifest, the password to the keyring and never into the manifest. "Fetch now"
 * fetches once with what is saved; nothing is changed on the mail server.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import type { AbrufErgebnis } from '../../../../core/actions/mail-eingang.ts';
import { can } from '../../../../core/config/abilities.ts';
import { runAction } from '../../../../core/commands/catalog/run.ts';
import type { MailboxSettings } from '../../../../core/presenters/einstellungen.ts';
import { appSession } from '../../data/session.ts';
import type { AppEntity } from '../../entities.ts';
import { errorText } from '../../error-text.ts';
import { _ } from '../../i18n.ts';
import { reads } from '../../read/index.ts';
import { showToast } from '../../toast.ts';
import '../../widgets/glossary-help.ts';
import type { BhGlossaryHelp } from '../../widgets/glossary-help.ts';
import { errorDialog } from '../dialogs.ts';
import Template from './belege-mail-group.blp?template';
import { followUsualPort, readPort, showPasswordStored } from './mail-felder.ts';
import type { SettingsHost } from './settings-host.ts';

/** In the order of the choices in the template. */
const ENCRYPTION = ['tls', 'none'] as const;
const USUAL_PORT = [993, 143];

export class BhBelegeMailGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhBelegeMailGroup',
                Template,
                InternalChildren: [
                    'help',
                    'server',
                    'port',
                    'encryption',
                    'user',
                    'password',
                    'folder',
                    'sender',
                    'at_start',
                    'save',
                    'forget',
                    'fetch',
                    'last',
                ],
            },
            this,
        );
    }

    declare private _help: BhGlossaryHelp;
    declare private _server: Adw.EntryRow;
    declare private _port: Adw.EntryRow;
    declare private _encryption: Adw.ComboRow;
    declare private _user: Adw.EntryRow;
    declare private _password: Adw.PasswordEntryRow;
    declare private _folder: Adw.EntryRow;
    declare private _sender: Adw.EntryRow;
    declare private _at_start: Adw.SwitchRow;
    declare private _save: Adw.ButtonRow;
    declare private _forget: Adw.ButtonRow;
    declare private _fetch: Adw.ButtonRow;
    declare private _last: Adw.ActionRow;

    private stored: boolean;

    constructor(
        private readonly settings: SettingsHost,
        private readonly entity: AppEntity,
        { account, passwordStored, lastFetch }: MailboxSettings,
    ) {
        super();
        this._help.explain('belege-aus-mail');
        const encryption = Math.max(0, ENCRYPTION.indexOf(account?.security ?? 'tls'));
        this._server.set_text(account?.host ?? '');
        this._encryption.set_selected(encryption);
        this._port.set_text(String(account?.port ?? USUAL_PORT[encryption]));
        this._user.set_text(account?.username ?? '');
        this._folder.set_text(account?.folder ?? 'INBOX');
        this._sender.set_text(account?.sender ?? '');
        this._at_start.set_active(account?.onStart === true);
        followUsualPort(this._encryption, this._port, USUAL_PORT);
        this.stored = passwordStored;
        showPasswordStored(this._password, this.stored);
        this.showLastFetch(lastFetch);
        if (!can('credentials')) this.onlyFetch();
    }

    /** The mailbox as it is set up can be read; setting it up names the server that gets the password. */
    private onlyFetch(): void {
        const setup = [
            this._server,
            this._port,
            this._encryption,
            this._user,
            this._password,
            this._folder,
            this._sender,
        ];
        for (const row of [...setup, this._at_start, this._save, this._forget]) row.set_visible(false);
    }

    private mailbox() {
        const server = this._server.get_text().trim();
        const username = this._user.get_text().trim();
        if (!server || !username) throw new Error(_('Server and user are required.'));
        return {
            entityId: this.entity.id,
            host: server,
            port: readPort(this._port),
            security: ENCRYPTION[this._encryption.get_selected()],
            username,
            folder: this._folder.get_text().trim() || 'INBOX',
            sender: this._sender.get_text().trim(),
            onStart: this._at_start.get_active(),
        };
    }

    private _onSave(): void {
        let input: ReturnType<BhBelegeMailGroup['mailbox']>;
        try {
            input = this.mailbox();
        } catch (err) {
            void errorDialog(this, _('Mailbox not saved'), errorText(err));
            return;
        }
        this.settings.saveWith(async () => {
            await runAction('setup_mailbox', input, { origin: 'desktop' });
            await this.savePassword(this._password.get_text());
        });
    }

    private async savePassword(password: string): Promise<void> {
        if (!password) return;
        await runAction('save_mailbox_password', { entityId: this.entity.id, password }, { origin: 'desktop' }).catch(
            () => {
                throw new Error(_('The password could not be saved in the keyring.'));
            },
        );
        this._password.set_text('');
        this.stored = true;
        showPasswordStored(this._password, true);
    }

    private async _onFetch(): Promise<void> {
        // Not sensitive while it runs, so a second fetch cannot start.
        this._fetch.set_sensitive(false);
        try {
            const input = { entityId: this.entity.id };
            const result = (await runAction('mail_fetch', input, { origin: 'desktop' })) as AbrufErgebnis;
            if (result.ok) showToast(result.zusammenfassung);
            else await errorDialog(this, _('Fetch not possible'), result.meldung);
        } catch (err) {
            await errorDialog(this, _('Fetch failed'), errorText(err));
        } finally {
            appSession().invalidate(this.entity.id);
            this._fetch.set_sensitive(true);
            const mailbox = await reads.mailbox(this.entity.id).catch(() => null);
            if (mailbox) this.showLastFetch(mailbox.lastFetch);
        }
    }

    private async _onForget(): Promise<void> {
        if (!this.stored) {
            showToast(_('No password is saved'));
            return;
        }
        try {
            const input = { entityId: this.entity.id };
            const answer = await runAction('delete_mailbox_password', input, { origin: 'desktop' });
            this.stored = (answer as { passwordStillStored: boolean }).passwordStillStored;
            showPasswordStored(this._password, this.stored);
            showToast(this.stored ? _('The password could not be deleted') : _('Password deleted'));
        } catch (err) {
            await errorDialog(this, _('The password could not be deleted'), errorText(err));
        }
    }

    private showLastFetch(last: MailboxSettings['lastFetch']): void {
        this._last.set_subtitle(
            last?.at ? `${last.at.slice(0, 16).replace('T', ' ')} · ${last.ergebnis ?? '—'}` : _('Never fetched yet.'),
        );
    }
}
