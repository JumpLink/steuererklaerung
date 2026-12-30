/**
 * <BhGeraeteGroup> — Einstellungen: the other devices of the person and what this one is among them (ADR 0006).
 *
 * The rows show what the files of the device node say, so they are the same whether the window runs the node
 * or `steuer serve` does. The window calls {@link refresh} when one of these files changes. Every button is a
 * catalog action.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gio from '@girs/gio-2.0';
import Gtk from '@girs/gtk-4.0';

import { runAction } from '../../../../core/commands/catalog/run.ts';
import type { DeviceView } from '../../../../core/devices/index.ts';
import type { DevicesPage } from '../../../../core/presenters/devices.ts';
import type { PendingChange, SyncStatus } from '../../../../core/vault/index.ts';
import { changeTitle, deviceText, folderText, roleText } from '../../device-text.ts';
import { errorText } from '../../error-text.ts';
import { can } from '../../../../core/config/abilities.ts';
import { _, _n, fmt } from '../../i18n.ts';
import { reads } from '../../read/index.ts';
import { relativeTime } from '../../relative-time.ts';
import { showToast } from '../../toast.ts';
import { confirmDialog, errorDialog } from '../dialogs.ts';
import { BhPairingCodeDialog } from '../pairing-code-dialog.ts';
import { BhPairingEnterDialog } from '../pairing-enter-dialog.ts';
import { BhPairingJoinDialog } from '../pairing-join-dialog.ts';
import { BhTextRow } from '../text-row.ts';
import { markup, pathSubtitle } from '../util.ts';
import { BhAenderungRow } from './aenderung-row.ts';
import { BhGeraetRow } from './geraet-row.ts';
import Template from './geraete-group.blp?template';

type PathText = ReturnType<typeof pathSubtitle>;

const when = (iso: string): string => relativeTime(Date.parse(iso));

export class BhGeraeteGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhGeraeteGroup',
                Template,
                InternalChildren: [
                    'error',
                    'role',
                    'role_icon',
                    'changes',
                    'folder',
                    'folder_clear',
                    'show_code',
                    'enter_code',
                    'become_main',
                ],
            },
            this,
        );
    }

    declare private _error: Adw.ActionRow;
    declare private _role: Adw.ActionRow;
    declare private _role_icon: Gtk.Image;
    declare private _changes: Adw.ExpanderRow;
    declare private _folder: Adw.ActionRow;
    declare private _folder_clear: Gtk.Button;
    declare private _show_code: Adw.ButtonRow;
    declare private _enter_code: Adw.ButtonRow;
    declare private _become_main: Adw.ButtonRow;

    private status: SyncStatus | null = null;
    private shownChanges = '';
    private changeRows: Gtk.Widget[] = [];
    private shownDevices = '';
    private readonly deviceRows = new Map<string, Adw.ActionRow | BhGeraetRow>();
    /** The devices that are open, so a new row for one of them opens again. */
    private readonly open = new Set<string>();

    /** Counts what was asked: the answer to an older question does not replace a newer one. */
    private asked = 0;

    /** A path is cut in the middle on a phone, where the whole one would fill four lines. */
    private readonly folderText: PathText;

    constructor() {
        super();
        this.folderText = pathSubtitle(this._folder);
        void this.refresh();
    }

    /** Read the files again. The rows with fields are built anew only when a device changed: that drops typed text. */
    async refresh(): Promise<void> {
        const mine = ++this.asked;
        let seen: DevicesPage | null = null;
        let error = '';
        try {
            seen = await reads.devices();
        } catch (err) {
            error = errorText(err);
        }
        if (mine !== this.asked) return;
        this._error.set_subtitle(markup(error));
        this.status = seen?.status ?? null;
        this._error.set_visible(!seen);
        this._show_code.set_visible(Boolean(seen));
        this._enter_code.set_visible(Boolean(seen));
        this._become_main.set_visible(Boolean(seen && !seen.status.changesBooks));
        this.showRole(seen);
        this.showChanges(seen);
        this.showFolder(seen);
        this.showDevices(seen);
    }

    // ── This device ────────────────────────────────────────────────────────────────────────────

    private showRole(seen: DevicesPage | null): void {
        const alone = seen?.overview.devices.length === 0 && seen.status.role === 'main' && !seen.status.supersededBy;
        this._role.set_visible(Boolean(seen) && !alone);
        if (!seen) return;
        const { title, subtitle } = roleText(seen.status, when);
        const wrong = seen.status.supersededBy || seen.status.progress?.error;
        this._role.set_title(title);
        this._role.set_subtitle(markup(subtitle));
        this._role_icon.set_from_icon_name(wrong ? 'dialog-warning-symbolic' : 'computer-symbolic');
    }

    private async _onBecomeMain(): Promise<void> {
        const former = this.status?.supersededBy?.name ?? this.status?.mainDevice?.name;
        const body = former
            ? fmt(
                  _(
                      'From now on your data is changed on this device. {device} stops as soon as the two meet. What was changed there and has not arrived here is not included.',
                  ),
                  { device: former },
              )
            : _('From now on your data is changed on this device.');
        const yes = await confirmDialog(this, {
            heading: _('Make this the main device?'),
            body,
            confirmLabel: _('Make main device'),
        });
        if (yes) await this.run('become_main_device', {}, _('This is the main device now'));
    }

    // ── The shared folder ──────────────────────────────────────────────────────────────────────

    private showFolder(seen: DevicesPage | null): void {
        const paired = seen?.overview.devices.some((device) => !device.revoked);
        this._folder.set_visible(Boolean(paired) && can('folders'));
        if (!seen) return;
        const { folder } = seen.status;
        this._folder_clear.set_visible(folder !== null);
        this.folderText.set(folderText(folder, when), folder?.path);
    }

    private async _onChooseFolder(): Promise<void> {
        const yes = await confirmDialog(this, {
            heading: _('Use a shared folder?'),
            body: _(
                'With a folder that all your devices see, for example from Nextcloud, Syncthing or a USB stick, they exchange the data even when they are never on at the same time. All of it lies there encrypted. Choose the folder on every device; after that they have to connect directly once.',
            ),
            confirmLabel: _('Choose folder'),
        });
        if (!yes) return;
        const dialog = new Gtk.FileDialog({ title: _('Shared folder'), modal: true });
        const root = this.get_root();
        dialog.select_folder(root instanceof Gtk.Window ? root : null, null, (_source, res) => {
            let file: Gio.File | null = null;
            try {
                file = dialog.select_folder_finish(res);
            } catch {
                return; // cancelled
            }
            const folder = file?.get_path();
            if (folder) void this.run('set_shared_folder', { folder }, _('Saved'));
        });
    }

    private _onClearFolder(): void {
        void this.run('set_shared_folder', { folder: null }, _('The folder is no longer used. What lies there stays.'));
    }

    // ── Changes on their way ───────────────────────────────────────────────────────────────────

    private showChanges(seen: DevicesPage | null): void {
        const changes = seen?.changes ?? [];
        this._changes.set_visible(changes.length > 0);
        const said = JSON.stringify(changes.map((change) => [change.id, change.state]));
        if (said === this.shownChanges) return;
        this.shownChanges = said;
        const refused = (seen?.status.refusedChanges ?? 0) > 0;
        this._changes.set_title(refused ? _('Changes that were not taken') : _('Changes on their way'));
        this._changes.set_subtitle(fmt(_n('{n} change', '{n} changes', changes.length), { n: changes.length }));
        this._changes.set_expanded(refused);
        for (const row of this.changeRows) this._changes.remove(row);
        this.changeRows = changes.map((change) => new BhAenderungRow(change, () => void this.discard(change)));
        for (const row of this.changeRows) this._changes.add_row(row);
    }

    private async discard(change: PendingChange): Promise<void> {
        const yes = await confirmDialog(this, {
            heading: _('Discard this change?'),
            body: fmt(_('{change} is dropped, together with waiting changes that build on it.'), {
                change: changeTitle(change),
            }),
            confirmLabel: _('Discard'),
            destructive: true,
        });
        if (yes) await this.run('discard_pending_change', { id: change.id }, _('Discarded'));
    }

    // ── The other devices ──────────────────────────────────────────────────────────────────────

    private showDevices(seen: DevicesPage | null): void {
        const devices = seen?.overview.devices ?? [];
        const main = seen?.status.supersededBy ? null : seen?.status.mainDevice?.id;
        const said = JSON.stringify([main, devices.map((d) => [d.id, d.name, d.revoked, d.addresses])]);
        if (said !== this.shownDevices) {
            this.shownDevices = said;
            this.buildDevices(devices, main);
        }
        // What changes by the minute goes into the rows that are there.
        if (seen) for (const d of devices) this.deviceRows.get(d.id)?.set_subtitle(deviceText(d, seen.status, when));
    }

    private buildDevices(devices: readonly DeviceView[], main: string | null | undefined): void {
        for (const row of this.deviceRows.values()) this.remove(row);
        this.deviceRows.clear();
        const below = [this._show_code, this._enter_code, this._become_main];
        for (const row of below) this.remove(row);
        for (const device of devices) {
            const row = device.revoked ? new BhTextRow(device.name) : this.deviceRow(device, device.id !== main);
            this.deviceRows.set(device.id, row);
            this.add(row);
        }
        for (const row of below) this.add(row);
    }

    private deviceRow(device: DeviceView, canJoin: boolean): BhGeraetRow {
        const row = new BhGeraetRow(device, canJoin, {
            update: (change) => void this.run('update_device', { device: device.id, ...change }, _('Saved')),
            join: () => new BhPairingJoinDialog().open(this, device, () => void this.refresh()),
            revoke: () => void this.revoke(device),
        });
        row.set_expanded(this.open.has(device.id));
        row.connect('notify::expanded', () => {
            if (row.get_expanded()) this.open.add(device.id);
            else this.open.delete(device.id);
        });
        return row;
    }

    private async revoke(device: DeviceView): Promise<void> {
        const yes = await confirmDialog(this, {
            heading: fmt(_('Revoke {device}?'), { device: device.name }),
            body: _('It is no longer let in until you pair it again. It keeps the data it already has.'),
            confirmLabel: _('Revoke'),
            destructive: true,
        });
        if (yes) await this.run('revoke_device', { device: device.id }, _('Revoked'));
    }

    private _onShowCode(): void {
        new BhPairingCodeDialog().openOver(this, () => void this.refresh());
    }

    private _onEnterCode(): void {
        new BhPairingEnterDialog(() => void this.refresh()).present(this);
    }

    private async run(action: string, input: Record<string, unknown>, done: string): Promise<void> {
        try {
            await runAction(action, input, { origin: 'desktop' });
            showToast(done);
        } catch (err) {
            await errorDialog(this, _('That did not work'), errorText(err));
        }
        await this.refresh();
    }
}
