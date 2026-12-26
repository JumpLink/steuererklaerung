/**
 * <BhMailVersandGroup> — Einstellungen: the SMTP account an entity mails its invoices through.
 *
 * The account goes to the manifest, the password to the keyring and never into the manifest. The entry for
 * a system account is a placeholder until `@gjsify/system-accounts` exists.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import type { MailAccountConfig } from '../../../../core/config/index.ts';
import { smtpAccountFor } from '../../../../core/mail/mail-sender.ts';
import { clearMailPassword, lookupMailPassword, storeMailPassword } from '../../data/mail-secret.ts';
import { desktopMailSender } from '../../data/mail-sender.ts';
import { loadInvoicing, saveMailAccount } from '../../data/settings.ts';
import type { AppEntity } from '../../entities.ts';
import { errorText } from '../../error-text.ts';
import { _ } from '../../i18n.ts';
import { showToast } from '../../toast.ts';
import { errorDialog } from '../dialogs.ts';
import { followUsualPort, readPort, showPasswordStored } from './mail-felder.ts';
import Template from './mail-versand-group.blp?template';
import type { SettingsHost } from './settings-host.ts';

/** In the order of the choices in the template. */
const ENCRYPTION = ['tls', 'starttls', 'none'] as const;
const USUAL_PORT = [465, 587, 25];

export class BhMailVersandGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhMailVersandGroup',
                Template,
                InternalChildren: ['server', 'port', 'encryption', 'user', 'password', 'from', 'sent_folder'],
            },
            this,
        );
    }

    declare private _server: Adw.EntryRow;
    declare private _port: Adw.EntryRow;
    declare private _encryption: Adw.ComboRow;
    declare private _user: Adw.EntryRow;
    declare private _password: Adw.PasswordEntryRow;
    declare private _from: Adw.EntryRow;
    declare private _sent_folder: Adw.EntryRow;

    private readonly account: MailAccountConfig | null;
    private stored: string | null;
    private testing = false;

    constructor(
        private readonly settings: SettingsHost,
        private readonly entity: AppEntity,
    ) {
        super();
        this.account = loadInvoicing(entity).mail ?? null;
        const encryption = Math.max(0, ENCRYPTION.indexOf(this.account?.security ?? 'tls'));
        this._server.set_text(this.account?.host ?? '');
        this._encryption.set_selected(encryption);
        this._port.set_text(String(this.account?.port ?? USUAL_PORT[encryption]));
        this._user.set_text(this.account?.username ?? '');
        this._from.set_text(this.account?.from ?? '');
        this._sent_folder.set_text(this.account?.imap?.sentFolder ?? '');
        followUsualPort(this._encryption, this._port, USUAL_PORT);
        this.stored = lookupMailPassword(entity.id);
        showPasswordStored(this._password, this.stored != null);
    }

    private typedAccount(): MailAccountConfig {
        const server = this._server.get_text().trim();
        const username = this._user.get_text().trim();
        const from = this._from.get_text().trim();
        if (!server || !username || !from) throw new Error(_('Server, user and sender address are required.'));
        const imap = this.typedImap();
        return {
            host: server,
            port: readPort(this._port),
            security: ENCRYPTION[this._encryption.get_selected()],
            username,
            from,
            ...(imap ? { imap } : {}),
        };
    }

    /** Host, port and login of the IMAP server come from the manifest and are kept; only the folder is set here. */
    private typedImap(): MailAccountConfig['imap'] {
        const sentFolder = this._sent_folder.get_text().trim();
        const { sentFolder: _previous, ...rest } = this.account?.imap ?? { port: 993, security: 'tls' as const };
        if (sentFolder) return { ...rest, sentFolder };
        return this.account?.imap ? rest : undefined;
    }

    private _onSave(): void {
        let account: MailAccountConfig;
        try {
            account = this.typedAccount();
        } catch (err) {
            void errorDialog(this, _('Account not saved'), errorText(err));
            return;
        }
        this.settings.saveWith(async () => {
            await saveMailAccount(this.entity, account);
            const typed = this._password.get_text();
            if (!typed) return;
            if (!storeMailPassword(this.entity.id, typed))
                throw new Error(_('The password could not be saved in the keyring.'));
            this._password.set_text('');
            this.stored = typed;
            showPasswordStored(this._password, true);
        });
    }

    /** Logs in and quits; nothing is sent. */
    private async _onTest(): Promise<void> {
        if (this.testing) return;
        this.testing = true;
        try {
            const account = this.typedAccount();
            const password = this._password.get_text() || this.stored;
            if (!password) throw new Error(_('The password is missing.'));
            await desktopMailSender.verify(smtpAccountFor(account, password));
            showToast(_('Signed in to the mail server'));
        } catch (err) {
            await errorDialog(this, _('Connection failed'), errorText(err));
        } finally {
            this.testing = false;
        }
    }

    private _onForget(): void {
        if (!this.stored) {
            showToast(_('No password is saved'));
        } else if (!clearMailPassword(this.entity.id)) {
            void errorDialog(this, _('Password not deleted'), _('The keyring could not be reached.'));
        } else {
            this.stored = null;
            showPasswordStored(this._password, false);
            showToast(_('Password deleted'));
        }
    }
}
