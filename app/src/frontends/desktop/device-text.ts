/** What the window says about the paired devices and the shared books. Free of GTK, so a test can run it. */

import type { DeviceView } from '../../core/devices/manage.ts';
import type { PendingChange, SyncStatus } from '../../core/vault/manage.ts';
import { translateDetail } from './error-detail-text.ts';
import { _, _n, fmt } from './i18n-helpers.ts';

/** How a moment is written, e.g. "5 min ago". The window passes its own wording. */
export type Moment = (iso: string) => string;

/** What this device is among the others, and for a copy how current it is. */
export function roleText(status: SyncStatus, when: Moment): { title: string; subtitle: string } {
    if (status.supersededBy) {
        return {
            title: _('No longer the main device'),
            subtitle: fmt(
                _('{device} is the main device now. This device changes nothing until you join it or take over again.'),
                { device: status.supersededBy.name },
            ),
        };
    }
    if (status.role === 'main') return { title: _('Main device'), subtitle: _('Your data is changed here.') };
    const title = status.role === 'server' ? _('Server with a copy') : _('Device with a copy');
    return { title, subtitle: copyText(status, when) };
}

function copyText(status: SyncStatus, when: Moment): string {
    const { progress } = status;
    if (progress?.error) {
        const text = translateDetail({ code: `vault-${progress.error.code}` }, _) ?? progress.error.message;
        return fmt(_('The last transfer failed: {error}'), { error: text });
    }
    if (progress?.receiving) {
        return fmt(_('Receiving {files} of {of} files …'), progress.receiving);
    }
    if (!status.syncedAt) return _('Waiting for the first copy. Until then you see the data from before.');
    const of = fmt(_('Copy from {when}'), { when: when(status.syncedAt) });
    return progress?.source ? of : `${of} · ${_('No connection to the main device')}`;
}

/** What the row of the shared folder says. */
export function folderText(folder: SyncStatus['folder'], when: Moment): string {
    if (!folder) return _('None. The devices exchange the data when they are connected.');
    if (!folder.found) return fmt(_('{path} is not there right now'), { path: folder.path });
    if (!folder.leftAt) return folder.path;
    return fmt(_('{path} · written {when}'), { path: folder.path, when: when(folder.leftAt) });
}

/** The one line above every page about what the person has to decide, or null. */
export function deviceBanner(status: SyncStatus): string | null {
    if (status.supersededBy) {
        return fmt(_('{device} is the main device now'), { device: status.supersededBy.name });
    }
    if (status.refusedChanges === 0) return null;
    return fmt(
        _n(
            '{n} change was not taken by the main device',
            '{n} changes were not taken by the main device',
            status.refusedChanges,
        ),
        { n: status.refusedChanges },
    );
}

/** The second line of a paired device. */
export function deviceText(device: DeviceView, status: SyncStatus, when: Moment): string {
    if (device.revoked) return _('Revoked, no longer let in');
    const parts = [
        device.connected
            ? _('Connected')
            : device.lastSeen
              ? fmt(_('Last connected {when}'), { when: when(device.lastSeen) })
              : _('Not connected yet'),
    ];
    if (status.mainDevice?.id === device.id) parts.unshift(_('Main device'));
    if (device.appVersion) parts.push(fmt(_('Version {version}'), { version: device.appVersion }));
    return parts.join(' · ');
}

/** What was changed, in the words of the window. An action without a name of its own keeps its id. */
export function changeTitle(change: PendingChange): string {
    const name = nameIn(change.input);
    const title = actionTitle(change.action);
    return name ? `${title}: ${name}` : title;
}

function actionTitle(action: string): string {
    switch (action) {
        case 'start_tracking':
            return _('Start time tracking');
        case 'stop_tracking':
            return _('Stop time tracking');
        case 'add_time_entry':
            return _('New time entry');
        case 'update_time_entry':
            return _('Change to a time entry');
        case 'remove_time_entry':
            return _('Deleted time entry');
        case 'assign_time_project':
            return _('Project of a time entry');
        case 'save_contact':
            return _('Contact');
        case 'remove_contact':
            return _('Deleted contact');
        case 'save_outgoing_invoice_draft':
            return _('Invoice draft');
        case 'delete_outgoing_invoice_draft':
            return _('Deleted invoice draft');
        case 'store_receipt':
            return _('Receipt');
        default:
            return action;
    }
}

function nameIn(input: unknown): string | null {
    const fields = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
    const invoice = fields.input as { recipient?: { name?: unknown } } | undefined;
    const person = [fields.firstName, fields.lastName].filter((part) => typeof part === 'string').join(' ');
    const found = [fields.name, person, fields.description, fields.filename, invoice?.recipient?.name].find(
        (value) => typeof value === 'string' && value.trim() !== '',
    );
    return typeof found === 'string' ? found.trim().slice(0, 60) : null;
}

/** Where a change stands, and why the main device did not take it. */
export function changeText(change: PendingChange): string {
    switch (change.state) {
        case 'conflict':
            return _('Not taken: this was changed on the main device in the meantime.');
        case 'rejected':
            return typeof change.answer === 'string' && change.answer !== ''
                ? fmt(_('Not taken: {reason}'), { reason: change.answer })
                : _('Not taken by the main device.');
        case 'not-shared':
            return _('Only here: made before the main device changed. Enter it again if it is still needed.');
        case 'queued':
            return _('Waits until the main device is reachable.');
        default:
            return _('On its way to the main device.');
    }
}

/** Whether the person can drop it: what is on its way may have been taken already. */
export function canDiscard(change: PendingChange): boolean {
    return change.state !== 'sent' && change.state !== 'accepted';
}
