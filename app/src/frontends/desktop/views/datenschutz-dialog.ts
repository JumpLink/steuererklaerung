/**
 * The privacy notice the ERiC licence prescribes before the software is used (§ 5): the short
 * Datenschutzhinweis, the full Datenschutzschreiben of the tax administration (Anhang 2 of the
 * licence, in the `lizenz.pdf` that ships with ERiC), and a confirmation. It also carries the note
 * about ERiC's local log files (§ 15).
 *
 * {@link ensurePrivacyAck} is called right before the first send, test or live. It resolves true
 * at once when this version of the notice was confirmed on this machine, else shows the dialog and
 * records the confirmation.
 */

import Adw from '@girs/adw-1';
import Gio from '@girs/gio-2.0';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';
import { runAction } from '../../../core/commands/catalog/run.ts';
import type { PrivacyNotice } from '../../../core/presenters/eric.ts';
import { _ } from '../i18n.ts';
import { reads } from '../read/index.ts';
import Template from './datenschutz-dialog.blp?template';

/** The official page the same letter is published on (fallback when no `lizenz.pdf` is on disk). */
const ELSTER_DEVELOPER_URL = 'https://www.elster.de/elsterweb/entwickler';

export class BhDatenschutzDialog extends Adw.AlertDialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhDatenschutzDialog',
                Template,
                InternalChildren: ['log_note', 'backup_note', 'open_button', 'read_check'],
            },
            this,
        );
    }

    declare private _log_note: Gtk.Label;
    declare private _backup_note: Gtk.Label;
    declare private _open_button: Gtk.Button;
    declare private _read_check: Gtk.CheckButton;

    constructor(private readonly notice: PrivacyNotice) {
        super();
        this.set_body(notice.text);
        this._log_note.set_label(notice.logs);
        this._backup_note.set_label(notice.backup);
        if (!notice.letterPath) this._open_button.set_label(_('Open the privacy letter on elster.de'));
    }

    /** Ask, and record the confirmation. True when it was given. */
    ask(parent: Gtk.Widget): Promise<boolean> {
        return new Promise((resolve) => {
            this.choose(parent, null, (_src, res) => {
                const confirmed = this.choose_finish(res) === 'confirm';
                if (confirmed) {
                    const version = String(this.notice.version);
                    void runAction('acknowledge_privacy', { version }, { origin: 'desktop' });
                }
                resolve(confirmed);
            });
        });
    }

    private _onOpen(): void {
        const root = this.get_root() as Gtk.Window | null;
        const { letterPath } = this.notice;
        if (letterPath) {
            new Gtk.FileLauncher({ file: Gio.File.new_for_path(letterPath) }).launch(root, null, () => {});
        } else {
            new Gtk.UriLauncher({ uri: ELSTER_DEVELOPER_URL }).launch(root, null, () => {});
        }
    }

    private _onRead(): void {
        this.set_response_enabled('confirm', this._read_check.get_active());
    }
}

/** True when the notice is (now) confirmed; false when the person cancelled. */
export async function ensurePrivacyAck(parent: Gtk.Widget): Promise<boolean> {
    const notice = await reads.privacyNotice();
    return notice === null || new BhDatenschutzDialog(notice).ask(parent);
}
