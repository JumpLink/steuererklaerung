/**
 * Settings → „Devices": the other devices of the person and what this one is among them (ADR 0006).
 *
 * The rows show what the files of the device node say, so they are the same whether the window runs
 * the node or `steuer serve` does. The window calls {@link DevicesGroup.refresh} when one of these
 * files changes. Every button is a catalog action.
 */

import Adw from '@girs/adw-1';
import Gtk from '@girs/gtk-4.0';

import { runAction } from '../../../../core/commands/catalog/run.ts';
import { DeviceFiles, listDevices, type DeviceOverview, type DeviceView } from '../../../../core/devices/index.ts';
import { pendingChanges, syncStatus, type PendingChange, type SyncStatus } from '../../../../core/vault/index.ts';
import { canDiscard, changeText, changeTitle, deviceText, roleText } from '../../device-text.ts';
import { errorText } from '../../error-text.ts';
import { _, _n, fmt } from '../../i18n.ts';
import { relativeTime } from '../../sync-controller.ts';
import { showToast } from '../../toast.ts';
import { confirmDialog, errorDialog } from '../dialogs.ts';
import { openEnterCodeDialog, openJoinDialog, openShowCodeDialog } from '../pairing-dialogs.ts';
import { markup } from '../util.ts';

interface Seen {
    overview: DeviceOverview;
    status: SyncStatus;
    changes: PendingChange[];
}

const when = (iso: string): string => relativeTime(Date.parse(iso));

export class DevicesGroup {
    readonly #group: Adw.PreferencesGroup;
    #rows: Gtk.Widget[] = [];
    #shown = '';
    /** Writes what changes by the minute into the rows that are there: rebuilding would drop typed text. */
    #texts: ((seen: Seen) => void)[] = [];
    readonly #open = new Set<string>();

    constructor(group: Adw.PreferencesGroup) {
        this.#group = group;
        this.refresh();
    }

    /** Read the files again. The rows are rebuilt only when there are other devices or changes. */
    refresh(): void {
        let seen: Seen;
        try {
            const files = new DeviceFiles();
            seen = { overview: listDevices(files), status: syncStatus(files), changes: pendingChanges(files) };
        } catch (err) {
            this.#show(`error ${errorText(err)}`, () => [
                new Adw.ActionRow({
                    title: _('The devices could not be read'),
                    subtitle: markup(errorText(err)),
                    subtitleLines: 0,
                }),
            ]);
            return;
        }
        const { status, overview, changes } = seen;
        const said = JSON.stringify([
            [status.role, status.changesBooks, status.mainDevice, status.supersededBy],
            overview.devices.map((d) => [d.id, d.name, d.revoked, d.addresses]),
            changes.map((c) => [c.id, c.state]),
        ]);
        this.#show(said, () => this.#build(seen));
        for (const write of this.#texts) write(seen);
    }

    #show(said: string, build: () => Gtk.Widget[]): void {
        if (said === this.#shown) return;
        this.#shown = said;
        for (const row of this.#rows) this.#group.remove(row);
        this.#texts = [];
        this.#rows = build();
        for (const row of this.#rows) this.#group.add(row);
    }

    #build({ overview, status, changes }: Seen): Gtk.Widget[] {
        const rows: Gtk.Widget[] = [];
        const alone = overview.devices.length === 0 && status.role === 'main' && !status.supersededBy;
        if (!alone) rows.push(this.#roleRow());
        if (changes.length > 0) rows.push(this.#changesRow(changes, status.refusedChanges > 0));
        for (const device of overview.devices) rows.push(this.#deviceRow(device, status));
        rows.push(
            buttonRow(_('Show a pairing code …'), () => openShowCodeDialog(this.#group, () => this.refresh())),
            buttonRow(_('Enter a pairing code …'), () => openEnterCodeDialog(this.#group, () => this.refresh())),
        );
        if (!status.changesBooks) {
            rows.push(buttonRow(_('Make this the main device …'), () => void this.#becomeMain(status)));
        }
        return rows;
    }

    // ── This device ────────────────────────────────────────────────────────────────────────────

    #roleRow(): Gtk.Widget {
        const row = new Adw.ActionRow({ subtitleLines: 0 });
        const icon = new Gtk.Image();
        row.add_prefix(icon);
        this.#texts.push(({ status: now }) => {
            const { title, subtitle } = roleText(now, when);
            row.set_title(title);
            row.set_subtitle(markup(subtitle));
            icon.set_from_icon_name(
                now.supersededBy || now.progress?.error ? 'dialog-warning-symbolic' : 'computer-symbolic',
            );
        });
        return row;
    }

    async #becomeMain(status: SyncStatus): Promise<void> {
        const former = status.supersededBy?.name ?? status.mainDevice?.name;
        const body = former
            ? fmt(
                  _(
                      'From now on your data is changed on this device. {device} stops as soon as the two meet. What was changed there and has not arrived here is not included.',
                  ),
                  { device: former },
              )
            : _('From now on your data is changed on this device.');
        const yes = await confirmDialog(this.#group, {
            heading: _('Make this the main device?'),
            body,
            confirmLabel: _('Make main device'),
        });
        if (yes) await this.#run('become_main_device', {}, _('This is the main device now'));
    }

    // ── Changes on their way ───────────────────────────────────────────────────────────────────

    #changesRow(changes: PendingChange[], refused: boolean): Gtk.Widget {
        const row = new Adw.ExpanderRow({
            title: refused ? _('Changes that were not taken') : _('Changes on their way'),
            subtitle: fmt(_n('{n} change', '{n} changes', changes.length), { n: changes.length }),
            expanded: refused,
        });
        for (const change of changes) {
            const item = new Adw.ActionRow({
                title: markup(changeTitle(change)),
                subtitle: markup(
                    change.createdAt ? `${when(change.createdAt)} · ${changeText(change)}` : changeText(change),
                ),
                subtitleLines: 0,
            });
            if (canDiscard(change)) {
                const drop = new Gtk.Button({ label: _('Discard'), valign: Gtk.Align.CENTER });
                drop.connect('clicked', () => void this.#discard(change));
                item.add_suffix(drop);
            }
            row.add_row(item);
        }
        return row;
    }

    async #discard(change: PendingChange): Promise<void> {
        const yes = await confirmDialog(this.#group, {
            heading: _('Discard this change?'),
            body: fmt(_('{change} is dropped, together with waiting changes that build on it.'), {
                change: changeTitle(change),
            }),
            confirmLabel: _('Discard'),
            destructive: true,
        });
        if (yes) await this.#run('discard_pending_change', { id: change.id }, _('Discarded'));
    }

    // ── The other devices ──────────────────────────────────────────────────────────────────────

    #deviceRow(device: DeviceView, status: SyncStatus): Gtk.Widget {
        const row = device.revoked
            ? new Adw.ActionRow({ title: markup(device.name) })
            : new Adw.ExpanderRow({ title: markup(device.name), expanded: this.#open.has(device.id) });
        this.#texts.push(({ overview, status: now }) => {
            const current = overview.devices.find((d) => d.id === device.id);
            if (current) row.set_subtitle(markup(deviceText(current, now, when)));
        });
        if (!(row instanceof Adw.ExpanderRow)) return row;
        row.connect('notify::expanded', () => {
            if (row.get_expanded()) this.#open.add(device.id);
            else this.#open.delete(device.id);
        });

        const name = new Adw.EntryRow({ title: _('Name'), text: device.name, showApplyButton: true });
        name.connect('apply', () => {
            void this.#run('update_device', { device: device.id, name: name.get_text() }, _('Saved'));
        });
        row.add_row(name);

        const address = new Adw.EntryRow({ title: _('Further address (host:port)'), showApplyButton: true });
        address.set_tooltip_text(_('For a VPN or a port forward. In the same network the devices find each other.'));
        address.connect('apply', () => {
            void this.#run('update_device', { device: device.id, addAddress: address.get_text() }, _('Saved'));
        });
        row.add_row(address);
        for (const known of device.addresses) row.add_row(this.#addressRow(device, known));

        if (status.mainDevice?.id !== device.id || status.supersededBy) {
            row.add_row(
                buttonRow(_('Use the data of this device …'), () => {
                    openJoinDialog(this.#group, device, () => this.refresh());
                }),
            );
        }
        const revoke = buttonRow(_('Revoke …'), () => void this.#revoke(device));
        revoke.add_css_class('destructive-action');
        row.add_row(revoke);
        return row;
    }

    #addressRow(device: DeviceView, address: string): Gtk.Widget {
        const row = new Adw.ActionRow({ title: markup(address) });
        const remove = new Gtk.Button({
            iconName: 'user-trash-symbolic',
            tooltipText: _('Remove address'),
            valign: Gtk.Align.CENTER,
        });
        remove.add_css_class('flat');
        remove.connect('clicked', () => {
            void this.#run('update_device', { device: device.id, removeAddress: address }, _('Saved'));
        });
        row.add_suffix(remove);
        return row;
    }

    async #revoke(device: DeviceView): Promise<void> {
        const yes = await confirmDialog(this.#group, {
            heading: fmt(_('Revoke {device}?'), { device: device.name }),
            body: _('It is no longer let in until you pair it again. It keeps the data it already has.'),
            confirmLabel: _('Revoke'),
            destructive: true,
        });
        if (yes) await this.#run('revoke_device', { device: device.id }, _('Revoked'));
    }

    async #run(action: string, input: Record<string, unknown>, done: string): Promise<void> {
        try {
            await runAction(action, input, { origin: 'desktop' });
            showToast(done);
        } catch (err) {
            await errorDialog(this.#group, _('That did not work'), errorText(err));
        }
        this.refresh();
    }
}

function buttonRow(title: string, onActivated: () => void): Adw.ButtonRow {
    const row = new Adw.ButtonRow({ title });
    row.connect('activated', onActivated);
    return row;
}
