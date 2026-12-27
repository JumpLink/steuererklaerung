/**
 * <BhErklaerungRow> — a page's explanatory paragraph as one closed row ("What is this?"), for a phone.
 *
 * Four paragraphs above the list eat the top third of a 360 px screen; they are context the second time
 * one opens the page, so they sit one tap away instead. In a template the words stand on the row alone,
 * as the first one of its group, and {@link foldOnPhone} gives them to the group on a desktop:
 *
 *     Adw.PreferencesGroup summary_group {
 *       $BhErklaerungRow explanation {
 *         text: _("…");
 *       }
 *     }
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { onNarrow } from '../widgets/narrow.ts';
import { explainerPlacement } from '../widgets/phone-rules.ts';
import Template from './erklaerung-row.blp?template';
import { markup } from './markup.ts';

export class BhErklaerungRow extends Adw.ExpanderRow {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhErklaerungRow',
                Template,
                Properties: {
                    text: GObject.ParamSpec.string(
                        'text',
                        'text',
                        'The paragraph behind the row',
                        GObject.ParamFlags.READWRITE,
                        '',
                    ),
                },
            },
            this,
        );
    }

    declare text: string;
}

/** The explanation is the group's description where there is room, and its first row on a phone. */
export function foldOnPhone(group: Adw.PreferencesGroup, explanation: BhErklaerungRow): void {
    const place = (narrow: boolean): void => {
        const folded = explainerPlacement(narrow, true) === 'expander';
        group.set_description(folded ? null : markup(explanation.text));
        explanation.set_visible(folded);
    };
    onNarrow(group, place);
}
