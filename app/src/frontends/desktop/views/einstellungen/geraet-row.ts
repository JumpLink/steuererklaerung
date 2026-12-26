/** <BhGeraetRow> — another device of the person: its name, its addresses, take its data over, revoke it. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import type { DeviceView } from '../../../../core/devices/index.ts';
import { BhAdresseRow } from './adresse-row.ts';
import Template from './geraet-row.blp?template';

export interface GeraetAktionen {
    update(change: { name?: string; addAddress?: string; removeAddress?: string }): void;
    join(): void;
    revoke(): void;
}

export class BhGeraetRow extends Adw.ExpanderRow {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhGeraetRow',
                Template,
                InternalChildren: ['device_name', 'address', 'join', 'revoke'],
            },
            this,
        );
    }

    declare private _device_name: Adw.EntryRow;
    declare private _address: Adw.EntryRow;
    declare private _join: Adw.ButtonRow;
    declare private _revoke: Adw.ButtonRow;

    constructor(
        device: DeviceView,
        /** Its data can be taken over: it is not the main device this one follows already. */
        canJoin: boolean,
        private readonly actions: GeraetAktionen,
    ) {
        super();
        this.set_title(device.name);
        this._device_name.set_text(device.name);
        for (const row of [this._join, this._revoke]) this.remove(row);
        for (const address of device.addresses)
            this.add_row(new BhAdresseRow(address, () => actions.update({ removeAddress: address })));
        for (const row of canJoin ? [this._join, this._revoke] : [this._revoke]) this.add_row(row);
    }

    private _onRename(): void {
        this.actions.update({ name: this._device_name.get_text() });
    }

    private _onAddAddress(): void {
        this.actions.update({ addAddress: this._address.get_text() });
    }

    private _onJoin(): void {
        this.actions.join();
    }

    private _onRevoke(): void {
        this.actions.revoke();
    }
}
