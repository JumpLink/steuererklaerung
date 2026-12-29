/** <BhUnencryptedRow> — says that others can read what goes to an address. A hint: a Paperless at home may have no https. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { isUnencrypted } from '../../../core/lib/unencrypted.ts';
import Template from './unencrypted-row.blp?template';

export class BhUnencryptedRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhUnencryptedRow', Template }, this);
    }

    /** Show or hide the hint for the address as it stands in its field; null when it is not in use. */
    judge(address: string | null): void {
        this.set_visible(address !== null && isUnencrypted(address));
    }
}
