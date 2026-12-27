/** <BhVertragRow> — one contract: what it costs a month, the last day to cancel, and the finding that matters most. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { deDate, eur } from '../../../core/lib/format.ts';
import { type ContractSummary, deadlineUrgency, type latestFinding } from '../../../core/contracts/contract-list.ts';
import { _, fmt } from '../i18n.ts';
import { pinnableCluster } from '../widgets/responsive.ts';
import {
    CYCLE_LABEL,
    deadlineBadge,
    findingCss,
    findingText,
    STATUS_CSS,
    STATUS_LABEL,
    URGENCY_CSS,
} from './vertrag-labels.ts';
import Template from './vertrag-row.blp?template';

export class BhVertragRow extends Adw.ActionRow {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhVertragRow',
                Template,
                InternalChildren: ['cluster', 'amount', 'finding', 'deadline', 'status'],
            },
            this,
        );
    }

    declare private _cluster: Adw.WrapBox;
    declare private _amount: Gtk.Label;
    declare private _finding: Gtk.Image;
    declare private _deadline: Gtk.Label;
    declare private _status: Gtk.Label;
    /**
     * Tell the row whether the view is narrow. The name is the one thing worth reading, so it gets a
     * second line there rather than "Project tool…", and the marks at the end may wrap.
     */
    readonly setNarrow: (narrow: boolean) => void;

    constructor(c: ContractSummary, finding: ReturnType<typeof latestFinding>, open: () => void) {
        super();
        const price = { amount: eur(c.amount ?? 0), cycle: c.cycle ? CYCLE_LABEL[c.cycle] : '' };
        this.set_title(c.name);
        this.set_subtitle(
            [
                c.counterparty?.trim(),
                c.cycle ? fmt(_('{amount} {cycle}'), price) : null,
                finding ? findingText(finding) : null,
            ]
                .filter(Boolean)
                .join(' · '),
        );
        this._amount.set_visible(c.monthlyAmount != null);
        this._amount.set_label(fmt(_('{amount} / month'), { amount: eur(c.monthlyAmount ?? 0) }));
        this._amount.set_tooltip_text(fmt(_('Derived from {amount} {cycle}'), price));
        this._finding.set_visible(finding != null);
        if (finding) {
            this._finding.add_css_class(findingCss(finding));
            this._finding.set_tooltip_text(findingText(finding));
        }
        this.showDeadline(c);
        this._status.set_visible(c.status !== 'active');
        this._status.set_label(STATUS_LABEL[c.status]);
        this._status.add_css_class(STATUS_CSS[c.status]);

        const pinCluster = pinnableCluster(this._cluster);
        this.setNarrow = (narrow) => {
            this.set_title_lines(narrow ? 2 : 1);
            pinCluster(narrow);
        };
        this.connect('activated', open);
    }

    private showDeadline({ deadline }: ContractSummary): void {
        const label = deadlineBadge(deadline);
        this._deadline.set_visible(Boolean(label));
        if (!label) return;
        this._deadline.set_label(label);
        this._deadline.add_css_class(URGENCY_CSS[deadlineUrgency(deadline)]);
        this._deadline.set_tooltip_text(
            deadline.kind === 'fixed'
                ? fmt(_('Give notice by {date} at the latest'), { date: deDate(deadline.latestNotice) })
                : _('Cancellable at any time'),
        );
    }
}
