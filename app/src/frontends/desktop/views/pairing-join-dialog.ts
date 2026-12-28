/** <BhPairingJoinDialog> — asks whether this device takes over the data of a paired one, and as what. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { can } from '../../../core/config/abilities.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { showToast } from '../toast.ts';
import { errorDialog } from './dialogs.ts';
import type { PairedDevice } from './pairing-enter-dialog.ts';
import Template from './pairing-join-dialog.blp?template';

export class BhPairingJoinDialog extends Adw.AlertDialog {
    static {
        GObject.registerClass({ GTypeName: 'BhPairingJoinDialog', Template }, this);
    }

    /** Ask, and take the data over when the person says so. `onEnd` runs after that. */
    open(parent: Gtk.Widget, device: PairedDevice, onEnd: () => void): void {
        this.set_heading(fmt(_('Use the data of {device}?'), { device: device.name }));
        if (can('serving')) {
            const server = _('A server is always on, keeps older copies and passes the data on to your other devices.');
            this.set_body(`${this.get_body()}\n\n${server}`);
        } else {
            this.remove_response('server');
        }
        this.connect('response', (_dialog, role) => {
            if (role !== 'client' && role !== 'server') return;
            showToast(_('Backing up …'));
            runAction('join_device', { device: device.id, role }, { origin: 'desktop' })
                .then(() => showToast(_('Backed up. The data arrives in the background.')))
                .catch((err: unknown) => errorDialog(parent, _('That did not work'), errorText(err)))
                .finally(onEnd);
        });
        this.present(parent);
    }
}
