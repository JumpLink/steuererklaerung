/**
 * <BhAbsendenAktionenRow> — what can be done with a return. A button that cannot be used yet says why.
 *
 * Whether something may be sent is decided in the core (`testReady`, `liveReady`), never here.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { mayRun } from '../../../core/config/abilities.ts';
import type { FormSubmissionState } from '../data/submission.ts';
import { _ } from '../i18n.ts';
import Template from './absenden-aktionen-row.blp?template';
import type { AbsendenAktionen } from './absenden-aktionen.ts';
import { hasPruefblatt } from './pruefblatt.ts';

/** Why a snapshot cannot be used, or null when it can. */
function snapshotProblem({ snapshot, stale }: FormSubmissionState): string | null {
    if (!snapshot) return _('Capture a snapshot first');
    return stale ? _('Snapshot outdated — capture it again') : null;
}

export class BhAbsendenAktionenRow extends Adw.ActionRow {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhAbsendenAktionenRow',
                Template,
                InternalChildren: [
                    'check_sheet',
                    'capture',
                    'validate',
                    'release',
                    'send_test',
                    'send_live',
                    'save_xml',
                ],
            },
            this,
        );
    }

    declare private _check_sheet: Gtk.Button;
    declare private _capture: Gtk.Button;
    declare private _validate: Gtk.Button;
    declare private _release: Gtk.Button;
    declare private _send_test: Gtk.Button;
    declare private _send_live: Gtk.Button;
    declare private _save_xml: Gtk.Button;

    /** @param ericAvailable whether ERiC is there where the return is sent from. */
    constructor(
        private readonly form: FormSubmissionState,
        private readonly actions: AbsendenAktionen,
        ericAvailable: boolean,
    ) {
        super();
        const { snapshot, signoffValid, testReady, testBlockers, liveReady, liveBlockers } = form;
        const noEric = ericAvailable ? null : _('ERiC not available');
        const problem = snapshotProblem(form);
        this._check_sheet.set_visible(hasPruefblatt(form.form));
        this._capture.set_label(snapshot ? _('Capture again') : _('Capture snapshot'));
        this.offer(
            this._validate,
            noEric ?? problem ?? (snapshot?.status === 'draft' ? null : _('The snapshot is already validated')),
            _('Check the snapshot locally against ERiC (no submission) — on success it is set to “validated”'),
        );
        this.offer(this._release, problem ?? (signoffValid ? _('Already released') : null));
        this.offer(
            this._send_test,
            noEric ?? (testReady ? null : (testBlockers[0] ?? _('A test submission is not possible yet'))),
        );
        this.offer(
            this._send_live,
            noEric ??
                (liveReady
                    ? null
                    : snapshot?.status === 'submitted'
                      ? _('Already submitted bindingly')
                      : (liveBlockers[0] ?? _('A live submission is not possible yet'))),
            _('Transmit bindingly to the Finanzamt (irreversible)'),
        );
        // Both freeze the figures, so a person does them where the books are.
        if (actions.sender)
            for (const button of [this._capture, this._release]) this.offer(button, _('Only on the main device'));
        for (const [button, action] of [
            [this._release, 'sign_off_filing'],
            [this._send_test, 'submit_filing'],
            [this._send_live, 'submit_filing'],
        ] as const)
            if (!mayRun(action)) this.offer(button, _('Only in the app itself, not in a browser'));
        this._save_xml.set_visible(!ericAvailable && form.form === 'ustva');
    }

    /** @param problem why the button cannot be used, or null when it can. */
    private offer(button: Gtk.Button, problem: string | null, hint: string | null = null): void {
        button.set_sensitive(problem === null);
        button.set_tooltip_text(problem ?? hint);
    }

    private _onCheckSheet(): void {
        void this.actions.saveCheckSheet(this.form);
    }

    private _onCapture(): void {
        void this.actions.capture(this.form);
    }

    private _onValidate(): void {
        void this.actions.validate(this.form);
    }

    private _onRelease(): void {
        void this.actions.release(this.form);
    }

    private _onSendTest(): void {
        void this.actions.sendTest(this.form);
    }

    private _onSendLive(): void {
        void this.actions.sendLive(this.form);
    }

    private _onSaveXml(): void {
        void this.actions.saveXml(this.form);
    }
}
