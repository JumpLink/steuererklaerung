/**
 * <BhFristenGruppe> — one kind of deadline.
 *
 * The kinds come from different places — Paperless, the ELSTER data, the register of filed returns — so
 * one that cannot be read says so in its own group instead of blanking the view, which also tells which
 * numbers not to trust right now. A group without rows reads as reassurance, not as something missing.
 *
 * On a phone the explanation is cut to two lines, and what is left goes behind a row: the list is the
 * content, not the words about it.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { onNarrow } from '../widgets/narrow.ts';
import { descriptionCap } from '../widgets/phone-rules.ts';
import './erklaerung-row.ts';
import type { BhErklaerungRow } from './erklaerung-row.ts';
import type { BhFristRow } from './frist-row.ts';
import Template from './fristen-gruppe.blp?template';
import { GroupRows, markup } from './util.ts';

const text = (name: string, blurb: string): GObject.ParamSpec =>
    GObject.ParamSpec.string(name, name, blurb, GObject.ParamFlags.READWRITE, '');

export class BhFristenGruppe extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhFristenGruppe',
                Template,
                InternalChildren: ['more', 'failed', 'nothing'],
                Properties: {
                    explanation: text('explanation', 'What these deadlines are'),
                    'nothing-due': text('nothing-due', 'What it says without a deadline'),
                },
            },
            this,
        );
    }

    declare explanation: string;
    declare nothing_due: string;
    declare private _more: BhErklaerungRow;
    declare private _failed: Adw.ActionRow;
    declare private _nothing: Adw.ActionRow;
    private readonly rows: GroupRows;
    private phone: boolean;

    constructor() {
        super();
        this.rows = new GroupRows(this);
        this.phone = false;
        onNarrow(this, (narrow) => {
            this.phone = narrow;
            this.explain();
        });
    }

    fill(rows: BhFristRow[], error?: string): void {
        this.explain();
        this.rows.fill(error ? [] : rows);
        this._failed.set_visible(Boolean(error));
        this._failed.set_subtitle(error ?? '');
        this._nothing.set_visible(!error && rows.length === 0);
    }

    private explain(): void {
        const { shown, rest } = descriptionCap(this.explanation ?? '', this.phone);
        this.set_description(markup(shown));
        this._more.text = rest ?? '';
        this._more.set_visible(rest != null);
    }
}
