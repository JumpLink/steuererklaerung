/** <BhZeitRow> — one tracked entry: when it began, what it was, how long, and whether it is invoiced. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { TimeRowStatus } from '../../../core/presenters/zeiten.ts';
import type { TimeListRow } from '../data/time.ts';
import { _ } from '../i18n.ts';
import { boundRowText, overflowLabel, pinnableCluster } from '../widgets/responsive.ts';
import Template from './zeit-row.blp?template';

/** The words of the invoice list: open is amber, done is green. */
const STATUS: Record<TimeRowStatus, { label: () => string; css: string }> = {
    open: { label: () => _('Open'), css: 'warning' },
    billed: { label: () => _('Invoiced'), css: 'success' },
    internal: { label: () => _('Internal'), css: 'dim-label' },
};

export class BhZeitRow extends Adw.ActionRow {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhZeitRow',
                Template,
                InternalChildren: ['start', 'cluster', 'duration', 'status', 'edit', 'delete'],
            },
            this,
        );
    }

    declare private _start: Gtk.Label;
    declare private _cluster: Adw.WrapBox;
    declare private _duration: Gtk.Label;
    declare private _status: Gtk.Label;
    declare private _edit: Gtk.Button;
    declare private _delete: Gtk.Button;
    /**
     * Tell the row whether the view is narrow. Wide, its words are cut on one line. Narrow, they wrap:
     * a label that is cut asks for almost no width, so the row gave everything to the marks and left "Ko…".
     */
    readonly setNarrow: (narrow: boolean) => void;

    constructor(
        item: TimeListRow,
        private readonly actions: { edit: () => void; remove: () => void },
    ) {
        super();
        this.set_title(item.title);
        this.set_tooltip_text(item.title);
        this.set_subtitle(
            [item.project, item.customer, item.estimated ? _('estimated') : null].filter(Boolean).join(' · '),
        );
        this._start.set_label(item.time);
        this._duration.set_label(item.duration);
        const { label, css } = STATUS[item.status];
        this._status.set_label(label());
        this._status.add_css_class(css);
        for (const button of [this._edit, this._delete]) {
            // The menu of a phone says what the button does, also where its tooltip says why it cannot.
            overflowLabel(button, button.get_tooltip_text() ?? '');
            button.set_sensitive(item.editable);
            if (!item.editable) button.set_tooltip_text(_('Already invoiced'));
        }

        const boundText = boundRowText(this);
        const pinCluster = pinnableCluster(this._cluster);
        this.setNarrow = (narrow) => {
            boundText(narrow);
            pinCluster(narrow);
        };
    }

    private _onEdit(): void {
        this.actions.edit();
    }

    private _onDelete(): void {
        this.actions.remove();
    }
}
