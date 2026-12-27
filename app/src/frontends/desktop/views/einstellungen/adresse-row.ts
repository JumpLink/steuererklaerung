/** <BhAdresseRow> — an address that a device is found at, with a button that forgets it. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import Template from './adresse-row.blp?template';

export class BhAdresseRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhAdresseRow', Template }, this);
    }

    constructor(
        address: string,
        private readonly forget: () => void,
    ) {
        super();
        this.set_title(address);
    }

    private _onRemove(): void {
        this.forget();
    }
}
