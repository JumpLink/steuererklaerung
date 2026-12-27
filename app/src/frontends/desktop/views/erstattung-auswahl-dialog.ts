/** <BhErstattungAuswahlDialog> — the payments a refund may belong to; picking one closes the dialog. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import Template from './erstattung-auswahl-dialog.blp?template';
import { BhNextRow } from './next-row.ts';

/** One payment to pick from. */
export interface Zahlung {
    line: string;
    subtitle: string;
    pick: () => void;
}

export class BhErstattungAuswahlDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            { GTypeName: 'BhErstattungAuswahlDialog', Template, InternalChildren: ['payments'] },
            this,
        );
    }

    declare private _payments: Adw.PreferencesGroup;

    constructor(zahlungen: readonly Zahlung[]) {
        super();
        for (const { line, subtitle, pick } of zahlungen) {
            const row = new BhNextRow().fill(line, subtitle);
            row.set_subtitle_lines(0);
            row.connect('activated', () => {
                this.close();
                pick();
            });
            this._payments.add(row);
        }
    }
}
