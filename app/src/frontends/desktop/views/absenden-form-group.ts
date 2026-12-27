/** <BhAbsendenFormGroup> — one return on its way to ELSTER: first how it stands, then what can be done. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { deDateTime } from '../../../core/lib/format.ts';
import type { FilingSnapshot, FormSubmissionState } from '../data/submission.ts';
import { _, fmt } from '../i18n.ts';
import { BhAbsendenAktionenRow } from './absenden-aktionen-row.ts';
import type { AbsendenAktionen } from './absenden-aktionen.ts';
import Template from './absenden-form-group.blp?template';
import { BhAbsendenHindernisRow } from './absenden-hindernis-row.ts';
import { BhEricWarningRow } from './eric-warning-row.ts';
import './status-pill.ts';
import type { BhStatusPill } from './status-pill.ts';
import { markup } from './util.ts';

const SNAPSHOT_STATUS: Record<FilingSnapshot['status'], { label: string; css: string }> = {
    draft: { label: _('Draft'), css: 'dim-label' },
    validated: { label: _('validated (passed the ERiC check)'), css: 'accent' },
    submitting: { label: _('submission open'), css: 'warning' },
    submitted: { label: _('submitted'), css: 'success' },
    superseded: { label: _('superseded'), css: 'dim-label' },
};

export class BhAbsendenFormGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhAbsendenFormGroup',
                Template,
                InternalChildren: ['gate', 'state', 'state_word', 'release', 'release_word', 'unlocked'],
            },
            this,
        );
    }

    declare private _gate: BhStatusPill;
    declare private _state: Adw.ActionRow;
    declare private _state_word: Gtk.Label;
    declare private _release: Adw.ActionRow;
    declare private _release_word: Gtk.Label;
    declare private _unlocked: Adw.ActionRow;

    constructor(form: FormSubmissionState, actions: AbsendenAktionen, ericAvailable: boolean) {
        super();
        const { gate, signoffValid, signoffReason } = form;
        this.set_title(markup(form.title));
        if (gate.unlocked) this._gate.say('success', _('✓ unlocked'));
        else this._gate.say('error', _('✗ locked'), 'changes-prevent-symbolic');
        this.fillState(form);
        this._release.set_subtitle(signoffValid ? _('released') : (signoffReason ?? _('no release')));
        this._release_word.set_label(signoffValid ? _('✓ released') : '—');
        this._release_word.set_css_classes(['caption', signoffValid ? 'success' : 'dim-label']);
        this._unlocked.set_visible(gate.unlocked);
        if (!gate.unlocked) for (const reason of gate.blockers) this.add(new BhAbsendenHindernisRow(reason));
        // How old ERiC is stands above all forms; a check missing for this form belongs here. The main device
        // has an ERiC of its own.
        for (const warning of actions.sender ? [] : form.ericWarnings)
            if (warning.kind === 'missing-plugin') this.add(new BhEricWarningRow().fill(warning, actions.ericBundled));
        this.add(new BhAbsendenAktionenRow(form, actions, ericAvailable));
    }

    private fillState({ snapshot, stale }: FormSubmissionState): void {
        if (!snapshot) {
            this._state.set_subtitle(_('No snapshot captured'));
            this._state_word.set_label('—');
            this._state_word.set_css_classes(['dim-label']);
            return;
        }
        const { label, css } = SNAPSHOT_STATUS[snapshot.status];
        const captured = fmt(_('captured {when}'), { when: deDateTime(snapshot.createdAt) });
        this._state.set_subtitle([label, ...(stale ? [_('⚠ outdated')] : []), captured].join(' · '));
        this._state_word.set_label(label);
        this._state_word.set_css_classes(['caption', css]);
    }
}
