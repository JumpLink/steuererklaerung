/** <BhGegenpruefungRow> — one figure checked against another way to compute it. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { CrossCheckResult } from '../../../core/actions/elster/cross-checks.ts';
import type { CrossCheckStatus } from '../../../core/elster/cross-check-summary.ts';
import { fmtDe } from '../../../core/lib/money.ts';
import { _, fmt } from '../i18n.ts';
import Template from './gegenpruefung-row.blp?template';

const STATUS: Record<CrossCheckStatus, { glyph: string; css: string }> = {
    ok: { glyph: '✓', css: 'success' },
    warn: { glyph: '⚠', css: 'warning' },
    error: { glyph: '✗', css: 'error' },
    info: { glyph: 'ℹ', css: 'dim-label' },
};

export class BhGegenpruefungRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhGegenpruefungRow', Template, InternalChildren: ['glyph'] }, this);
    }

    declare private _glyph: Gtk.Label;

    constructor({ label, detail, status, expected, actual, delta }: CrossCheckResult) {
        super();
        const figures = [
            expected != null && fmt(_('expected {amount} €'), { amount: fmtDe(expected) }),
            actual != null && fmt(_('actual {amount} €'), { amount: fmtDe(actual) }),
            delta != null && `Δ ${fmtDe(delta)} €`,
        ].filter(Boolean);
        this.set_title(label);
        this.set_subtitle([detail, ...(figures.length ? [figures.join(' · ')] : [])].join('\n'));
        this._glyph.set_label(STATUS[status].glyph);
        this._glyph.set_css_classes([STATUS[status].css, 'title-3']);
    }
}
