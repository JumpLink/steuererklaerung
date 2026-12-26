/** What the two mail accounts of an entity have in common: the port that follows the encryption, and the password. */

import type Adw from '@girs/adw-1';

import { _ } from '../../i18n.ts';

/** Follow the encryption with its usual port, unless the person typed another one. `usual` is in the order of the choices. */
export function followUsualPort(encryption: Adw.ComboRow, port: Adw.EntryRow, usual: readonly number[]): void {
    encryption.connect('notify::selected', () => {
        const typed = port.get_text();
        if (!typed || usual.map(String).includes(typed)) port.set_text(String(usual[encryption.get_selected()]));
    });
}

export function readPort(row: Adw.EntryRow): number {
    const port = Number.parseInt(row.get_text().trim(), 10);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(_('The port is invalid.'));
    return port;
}

/** The password itself is never shown, only whether there is one. */
export function showPasswordStored(row: Adw.PasswordEntryRow, stored: boolean): void {
    row.set_title(stored ? _('Password (saved)') : _('Password'));
}
