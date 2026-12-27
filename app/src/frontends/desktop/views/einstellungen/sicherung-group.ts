/**
 * <BhSicherungGroup> — Einstellungen: "Back up now", the last backup, the folder and how many to keep.
 *
 * Restoring is done by hand (docs/app/backup.md). The settings are the person's, not the manifest's.
 */

import Adw from '@girs/adw-1';
import type Gio from '@girs/gio-2.0';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { runAction } from '../../../../core/commands/catalog/run.ts';
import { can } from '../../../../core/config/abilities.ts';
import type { BackupSettings } from '../../../../core/presenters/einstellungen.ts';
import { isBackupRunning, runBackupInBackground } from '../../background-backup.ts';
import { errorText } from '../../error-text.ts';
import { _, fmt } from '../../i18n.ts';
import { reads } from '../../read/index.ts';
import { showToast } from '../../toast.ts';
import { pathSubtitle } from '../util.ts';
import Template from './sicherung-group.blp?template';

type PathText = ReturnType<typeof pathSubtitle>;

export class BhSicherungGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhSicherungGroup',
                Template,
                InternalChildren: ['now', 'last', 'spinner', 'folder', 'keep'],
            },
            this,
        );
    }

    declare private _now: Adw.ButtonRow;
    declare private _last: Adw.ActionRow;
    declare private _spinner: Adw.Spinner;
    declare private _folder: Adw.ActionRow;
    declare private _keep: Adw.SpinRow;

    /** A path is cut in the middle on a phone, where the whole one would fill four lines. */
    private readonly lastText: PathText;
    private readonly folderText: PathText;
    private filling = false;

    constructor() {
        super();
        this.lastText = pathSubtitle(this._last);
        this.folderText = pathSubtitle(this._folder);
        this._folder.set_visible(can('folders'));
        this._keep.connect('notify::value', () => {
            if (!this.filling) void this.save({ keep: Math.round(this._keep.get_value()) });
        });
        // Opened while one runs: pick that one up instead of offering a second.
        if (isBackupRunning()) this._onNow();
    }

    fill(backup: BackupSettings): void {
        this.filling = true;
        this._keep.set_value(backup.keep);
        this.filling = false;
        this.showStored(backup);
    }

    /** The number is left alone: somebody may be changing it while the answer is on its way. */
    private async showStoredAnew(): Promise<void> {
        try {
            this.showStored(await reads.backupSettings());
        } catch (err) {
            showToast(errorText(err), 6);
        }
    }

    private showStored({ folder, lastAt, lastPath }: BackupSettings): void {
        if (lastAt) {
            const time = new Date(lastAt).toLocaleString();
            this.lastText.set(fmt(_('{time} in {path}'), { time, path: lastPath ?? '' }), lastPath);
        } else {
            this.lastText.set(_('Never'));
        }
        this.folderText.set(folder);
    }

    private showRunning(running: boolean): void {
        this._now.set_sensitive(!running);
        this._now.set_title(running ? _('Backing up …') : _('Back up now'));
        this._spinner.set_visible(running);
    }

    /** A process of its own copies; the window only waits, so it keeps drawing. */
    private async _onNow(): Promise<void> {
        this.showRunning(true);
        try {
            const { path } = await runBackupInBackground('manual');
            showToast(fmt(_('Backup saved: {path}'), { path }));
        } catch (err) {
            showToast(fmt(_('Backup failed: {error}'), { error: errorText(err) }));
        } finally {
            this.showRunning(false);
            await this.showStoredAnew();
        }
    }

    private _onChooseFolder(): void {
        const dialog = new Gtk.FileDialog({ title: _('Backup folder'), modal: true });
        const root = this.get_root();
        dialog.select_folder(root instanceof Gtk.Window ? root : null, null, (_source, res) => {
            let file: Gio.File | null = null;
            try {
                file = dialog.select_folder_finish(res);
            } catch {
                return; // cancelled
            }
            const dir = file?.get_path();
            if (dir) void this.save({ dir });
        });
    }

    private async save(backup: { dir?: string; keep?: number }): Promise<void> {
        try {
            await runAction('patch_user_settings', { patch: { backup } }, { origin: 'desktop' });
        } catch (err) {
            showToast(errorText(err), 6);
        }
        await this.showStoredAnew();
    }
}
