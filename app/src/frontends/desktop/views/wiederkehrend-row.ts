/**
 * <BhWiederkehrendRow> — what is billed again and again: when it is due next, and the draft from its template.
 *
 * The draft goes to the back-end directly, so it works for Qonto too, where the form for a new invoice
 * does not. Every entry can be changed, a paused one as well: pausing parks something one means to
 * come back to.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { deDate, eur } from '../../../core/lib/format.ts';
import type { RecurringDueEntry } from '../../../core/presenters/rechnungen.ts';
import { _, _n, _p, fmt } from '../i18n.ts';
import { phoneSubtitleLines } from '../widgets/phone-rules.ts';
import { boundRowText, overflowLabel, pinnableCluster } from '../widgets/responsive.ts';
import Template from './wiederkehrend-row.blp?template';

const STATUS: Record<string, { label: string; css: string }> = {
    overdue: { label: _p('recurring status', 'overdue'), css: 'error' },
    'due-soon': { label: _p('recurring status', 'due soon'), css: 'warning' },
    upcoming: { label: _p('recurring status', 'planned'), css: 'dim-label' },
    paused: { label: _p('recurring status', 'paused'), css: 'dim-label' },
    cancelled: { label: _p('recurring status', 'cancelled'), css: 'dim-label' },
};

function whenText(days: number): string {
    if (days < 0) return fmt(_n('{n} day overdue', '{n} days overdue', -days), { n: -days });
    return days === 0 ? _('today') : fmt(_n('in {n} day', 'in {n} days', days), { n: days });
}

export class BhWiederkehrendRow extends Adw.ActionRow {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhWiederkehrendRow',
                Template,
                InternalChildren: ['cluster', 'amount', 'status', 'draft', 'draft_label'],
            },
            this,
        );
    }

    declare private _cluster: Adw.WrapBox;
    declare private _amount: Gtk.Label;
    declare private _status: Gtk.Label;
    declare private _draft: Gtk.Button;
    declare private _draft_label: Gtk.Label;
    /** Tell the row whether the view is narrow, where its words and buttons may wrap. */
    readonly setNarrow: (narrow: boolean) => void;

    constructor(
        e: RecurringDueEntry,
        private readonly actions: { draft: () => void; edit: () => void },
    ) {
        super();
        const due = fmt(_('due {date} ({when})'), { date: deDate(e.dueDate), when: whenText(e.daysUntilDue) });
        const last = e.lastInvoiceNumber ? fmt(_('last {number}'), { number: e.lastInvoiceNumber }) : null;
        this.set_title(e.customer);
        this.set_subtitle([e.description || e.domains.join(', ') || e.customer, due, last].filter(Boolean).join(' · '));
        const { label, css } = STATUS[e.status] ?? STATUS.upcoming;
        this._amount.set_label(eur(e.totals.gross));
        this._status.set_label(label);
        this._status.add_css_class(css);
        this._draft.set_visible(e.status !== 'paused' && e.status !== 'cancelled');
        // In the menu of a phone; a button with a child of its own has no label to take it from.
        overflowLabel(this._draft, this._draft_label.get_label());

        const boundText = boundRowText(this, { narrowSubtitleLines: phoneSubtitleLines(true) });
        const pinCluster = pinnableCluster(this._cluster);
        this.setNarrow = (narrow) => {
            boundText(narrow);
            pinCluster(narrow);
        };
    }

    /** While the draft is made the button says so and cannot be pressed again. */
    setDrafting(on: boolean): void {
        this._draft.set_sensitive(!on);
        this._draft_label.set_label(on ? _('Creating draft …') : _('Create draft'));
    }

    private _onDraft(): void {
        this.actions.draft();
    }

    private _onEdit(): void {
        this.actions.edit();
    }
}
