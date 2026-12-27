/**
 * „Vor der Abgabe klären" — the findings to look at before a USt-VA or the annual returns go out
 * (Idee 10), shared by the Absenden section and the USt-VA view.
 *
 * The open double-payment cases come as plain warning lines (their decision lives at the invoice); the
 * Prüfungen vor der Abgabe and the Geld-Prüfungen' warnings come as hint cards with the affected
 * bookings and their actions, the same cards as among the hints of the reports. A warning, never a
 * block: the submission buttons below stay as they are.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { YearHinweis } from '../../../core/presenters/hinweise.ts';
import type { HinweisKontext } from './hinweis-handlung.ts';
import { BhHinweisKarte } from './hinweis-karte.ts';
import { BhInfoRow } from './info-row.ts';
import Template from './vor-abgabe-group.blp?template';

export class BhVorAbgabeGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass({ GTypeName: 'BhVorAbgabeGroup', Template }, this);
    }

    fill(
        parent: Gtk.Widget,
        ctx: HinweisKontext,
        hinweise: readonly YearHinweis[],
        warnungen: readonly string[],
    ): void {
        for (const text of warnungen) {
            const row = new BhInfoRow(text, '', 'warning');
            row.set_title_lines(0);
            this.add(row);
        }
        for (const h of hinweise) {
            const card = new BhHinweisKarte(h, parent, ctx);
            card.set_margin_top(6); // a group sets rows apart, not cards
            this.add(card);
        }
    }
}

/** The group, or null when there is nothing to clear. */
export function vorAbgabeGroup(
    parent: Gtk.Widget,
    ctx: HinweisKontext,
    hinweise: readonly YearHinweis[],
    warnungen: readonly string[] = [],
): BhVorAbgabeGroup | null {
    if (hinweise.length === 0 && warnungen.length === 0) return null;
    const group = new BhVorAbgabeGroup();
    group.fill(parent, ctx, hinweise, warnungen);
    return group;
}
