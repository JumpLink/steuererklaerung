/**
 * Einstellungen → Belege aus Mail (Idee 15): the mail folder the built-in DMS fetches receipts from.
 * Server, port, encryption, user, folder and sender filter go to the manifest; the password goes to
 * the keyring and never into the manifest. „Jetzt abrufen“ fetches once and shows the result line;
 * nothing is changed on the mail server. With Paperless the group only points to Paperless' mail rules.
 */

import Adw from '@girs/adw-1';
import Gtk from '@girs/gtk-4.0';

import { mailEingangStatus, paperlessMailHint, type AbrufErgebnis } from '../../../../core/actions/mail-eingang.ts';
import { runAction } from '../../../../core/commands/catalog/run.ts';
import { loadMailEingang } from '../../../../core/config/index.ts';
import { hasStoredMailEingangPassword, lookupMailEingangPassword } from '../../../../core/mail/mail-eingang-secret.ts';
import { appSession } from '../../data/session.ts';
import { loadDms } from '../../data/settings.ts';
import type { AppEntity } from '../../entities.ts';
import { _ } from '../../i18n.ts';
import { errorText } from '../../error-text.ts';
import { showToast } from '../../toast.ts';
import { BhGlossaryHelp, lernmodusOn } from '../../widgets/glossary-help.ts';
import { errorDialog } from '../dialogs.ts';
import type { SettingsHost } from './rows.ts';
import { plainActionRow } from '../plain-rows.ts';

const SECURITY = ['tls', 'none'] as const;
const securityLabels = (): string[] => ['TLS (Port 993)', _('None (local only)')];
const DEFAULT_PORT: Record<(typeof SECURITY)[number], number> = { tls: 993, none: 143 };

export function buildBelegeMailGroup(host: SettingsHost, entity: AppEntity, parent: Gtk.Widget): Adw.PreferencesGroup {
    const group = new Adw.PreferencesGroup({
        title: _('Receipts from mail'),
        description: _(
            'PDF and e-invoice attachments of new messages in a folder land in the receipt inbox. It only reads — nothing is marked, moved or deleted. The password lives in the keyring.',
        ),
    });
    group.set_header_suffix(new BhGlossaryHelp('belege-aus-mail', lernmodusOn()));

    if (loadDms(entity).type === 'paperless') {
        group.add(new Adw.ActionRow({ title: _('Set up with Paperless'), subtitle: paperlessMailHint() }));
        return group;
    }

    const account = loadMailEingang(entity.id);
    let storedPassword = hasStoredMailEingangPassword(entity.id);

    const hostRow = new Adw.EntryRow({ title: _('Server') });
    const portRow = new Adw.EntryRow({ title: _('Port') });
    const securityRow = new Adw.ComboRow({ title: _('Encryption'), model: Gtk.StringList.new(securityLabels()) });
    const userRow = new Adw.EntryRow({ title: _('User') });
    const passwordRow = new Adw.PasswordEntryRow({ title: storedPassword ? _('Password (saved)') : _('Password') });
    const folderRow = new Adw.EntryRow({ title: _('Folder (e.g. INBOX or Belege)') });
    const senderRow = new Adw.EntryRow({ title: _('Only from senders containing … (optional)') });
    const startRow = new Adw.SwitchRow({
        title: _('Fetch when the app starts'),
        subtitle: _('Otherwise only on „Jetzt abrufen“.'),
    });

    hostRow.set_text(account?.host ?? '');
    securityRow.set_selected(Math.max(0, SECURITY.indexOf(account?.security ?? 'tls')));
    portRow.set_text(String(account?.port ?? DEFAULT_PORT[SECURITY[securityRow.get_selected()]]));
    userRow.set_text(account?.username ?? '');
    folderRow.set_text(account?.folder ?? 'INBOX');
    senderRow.set_text(account?.sender ?? '');
    startRow.set_active(account?.onStart === true);

    securityRow.connect('notify::selected', () => {
        const known = Object.values(DEFAULT_PORT).map(String);
        if (!portRow.get_text() || known.includes(portRow.get_text()))
            portRow.set_text(String(DEFAULT_PORT[SECURITY[securityRow.get_selected()]]));
    });
    for (const row of [hostRow, portRow, securityRow, userRow, passwordRow, folderRow, senderRow, startRow])
        group.add(row);

    const mailbox = () => {
        const server = hostRow.get_text().trim();
        const username = userRow.get_text().trim();
        const port = Number.parseInt(portRow.get_text().trim(), 10);
        if (!server || !username) throw new Error(_('Server and user are required.'));
        if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(_('The port is invalid.'));
        return {
            entityId: entity.id,
            host: server,
            port,
            security: SECURITY[securityRow.get_selected()],
            username,
            folder: folderRow.get_text().trim() || 'INBOX',
            sender: senderRow.get_text().trim(),
            onStart: startRow.get_active(),
        };
    };

    const save = new Adw.ButtonRow({ title: _('Save mailbox') });
    save.add_css_class('suggested-action');
    save.connect('activated', () => {
        if (host.isFilling()) return;
        let input: ReturnType<typeof mailbox>;
        try {
            input = mailbox();
        } catch (err) {
            void errorDialog(parent, _('Mailbox not saved'), errorText(err));
            return;
        }
        host.saveWith(async () => {
            const password = passwordRow.get_text();
            await runAction('setup_mailbox', input, { origin: 'desktop' });
            if (!password) return;
            await runAction('save_mailbox_password', { entityId: entity.id, password }, { origin: 'desktop' }).catch(
                () => {
                    throw new Error(_('The password could not be saved in the keyring.'));
                },
            );
            storedPassword = true;
            passwordRow.set_text('');
            passwordRow.set_title(_('Password (saved)'));
        });
    });
    group.add(save);

    const result = plainActionRow({ title: _('Last fetch'), subtitle: lastLine(entity.id) });
    result.set_subtitle_lines(0);
    const refreshResult = (): void => result.set_subtitle(lastLine(entity.id));

    let fetching = false;
    const fetchRow = new Adw.ButtonRow({ title: _('Fetch now') });
    fetchRow.connect('activated', () => {
        if (fetching) return;
        void (async () => {
            fetching = true;
            fetchRow.set_sensitive(false);
            try {
                // Saved settings are what is fetched; an unsaved edit is not.
                const r = (await runAction(
                    'mail_fetch',
                    { entityId: entity.id },
                    { origin: 'desktop' },
                )) as AbrufErgebnis;
                if (!r.ok) await errorDialog(parent, _('Fetch not possible'), r.meldung);
                else showToast(r.zusammenfassung);
            } catch (err) {
                await errorDialog(parent, _('Fetch failed'), errorText(err));
            } finally {
                appSession().invalidate(entity.id);
                fetching = false;
                fetchRow.set_sensitive(true);
                refreshResult();
            }
        })();
    });
    group.add(fetchRow);
    group.add(result);

    const forget = new Adw.ButtonRow({ title: _('Delete the saved password') });
    forget.add_css_class('destructive-action');
    forget.connect('activated', () => {
        if (!storedPassword) {
            showToast(_('No password is saved'));
            return;
        }
        void runAction('delete_mailbox_password', { entityId: entity.id }, { origin: 'desktop' })
            .then((answer) => {
                storedPassword = (answer as { passwordStillStored: boolean }).passwordStillStored;
                passwordRow.set_title(storedPassword ? _('Password (saved)') : _('Password'));
                showToast(storedPassword ? _('The password could not be deleted') : _('Password deleted'));
            })
            .catch((err: unknown) => errorDialog(parent, _('The password could not be deleted'), errorText(err)));
    });
    group.add(forget);
    return group;
}

function lastLine(entityId: string): string {
    const s = mailEingangStatus(entityId, lookupMailEingangPassword(entityId) != null);
    if (!s.letzterAbruf?.at) return _('Never fetched yet.');
    return `${s.letzterAbruf.at.slice(0, 16).replace('T', ' ')} · ${s.letzterAbruf.ergebnis ?? '—'}`;
}
