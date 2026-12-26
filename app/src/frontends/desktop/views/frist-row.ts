/** <BhFristRow> — one deadline, with the button that ticks it off: a list one cannot act on is a list one stops opening. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { eur } from '../../../core/lib/format.ts';
import { _, _n, fmt } from '../i18n.ts';
import { phoneRowActions } from '../widgets/responsive.ts';
import Template from './frist-row.blp?template';

export interface Urgency {
    text: string;
    css: 'error' | 'warning' | 'dim-label';
}

/** How a due date reads, and how urgent it looks. */
export function urgency(daysUntil: number | null, overdue: boolean): Urgency {
    if (overdue) {
        const n = daysUntil == null ? null : Math.abs(daysUntil);
        const text = n == null ? _('overdue') : fmt(_n('overdue by {n} day', 'overdue by {n} days', n), { n });
        return { text, css: 'error' };
    }
    if (daysUntil == null) return { text: _('no deadline'), css: 'dim-label' };
    if (daysUntil === 0) return { text: _('due today'), css: 'warning' };
    if (daysUntil === 1) return { text: _('due tomorrow'), css: 'warning' };
    // Two weeks is the point where a deadline stops being "later" and becomes something to act on.
    return {
        text: fmt(_n('in {n} day', 'in {n} days', daysUntil), { n: daysUntil }),
        css: daysUntil <= 14 ? 'warning' : 'dim-label',
    };
}

export interface FristZeile {
    title: string;
    /** The words under the title; empty ones are left out. */
    facts: readonly (string | null | undefined)[];
    urgency?: Urgency;
    amount?: number | null;
    /** Whether the amount is late and shows in red. */
    late?: boolean;
    action?: { label: string; run: () => void };
    /** What a press on the row itself does. */
    open?: () => void;
}

export class BhFristRow extends Adw.ActionRow {
    static {
        GObject.registerClass(
            { GTypeName: 'BhFristRow', Template, InternalChildren: ['urgency', 'cluster', 'amount', 'action'] },
            this,
        );
    }

    declare private _urgency: Gtk.Label;
    declare private _cluster: Adw.WrapBox;
    declare private _amount: Gtk.Label;
    declare private _action: Gtk.Button;

    constructor(private readonly line: FristZeile) {
        super();
        const { urgency: badge, amount, late, action, open } = line;
        this.set_title(line.title);
        this.set_subtitle(line.facts.filter(Boolean).join('  ·  '));
        this._urgency.set_visible(badge != null);
        if (badge) {
            this._urgency.set_label(badge.text);
            this._urgency.add_css_class(badge.css);
        }
        this._amount.set_visible(amount != null);
        this._amount.set_label(eur(amount ?? 0));
        if (late) this._amount.add_css_class('error');
        this._action.set_visible(action != null);
        this._action.set_label(action?.label ?? '');
        this._cluster.set_visible(amount != null || action != null);
        // One action stays a button on a phone too, but gets the size of a thumb.
        phoneRowActions(this._cluster);
        this.set_activatable(open != null);
        if (open) this.connect('activated', open);
    }

    private _onAction(): void {
        this.line.action?.run();
    }
}
