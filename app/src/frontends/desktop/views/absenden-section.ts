/**
 * <BhAbsendenSection> — how far every return is on its way to ELSTER, and the steps up to there.
 *
 * It loads by itself, apart from the plan above it, so that a step reloads only this section. All state comes
 * from the core (data/submission.ts). Before the forms stands what to settle first: a warning that stops nothing.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { ericPlatformSupported } from '../../../core/actions/elster/eric-status.ts';
import { ericVersionLabel } from '../../../core/actions/elster/eric-warnings.ts';
import type { YearHinweis } from '../../../core/presenters/hinweise.ts';
import {
    sendingDevice,
    type SendingDevice,
    type SubmissionOverview,
    type SubmissionTarget,
} from '../data/submission.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { reads } from '../read/index.ts';
import { AbsendenAktionen } from './absenden-aktionen.ts';
import { BhAbsendenFormGroup } from './absenden-form-group.ts';
import Template from './absenden-section.blp?template';
import './eric-warning-row.ts';
import type { BhEricWarningRow } from './eric-warning-row.ts';
import './status-pill.ts';
import type { BhStatusPill } from './status-pill.ts';
import { LoadToken, applyScrollToHook, clearChildren } from './util.ts';
import { vorAbgabeGroup } from './vor-abgabe-group.ts';

/** Who checks and sends, when this device holds a copy. */
function senderText({ name, eric }: SendingDevice): string {
    const device = name || _('The main device');
    if (!eric) return fmt(_('{device} checks and sends, and it is not connected right now'), { device });
    if (!eric.available) return fmt(_('{device} checks and sends, and has no ERiC'), { device });
    return `${fmt(_('{device} checks and sends'), { device })} · ${eric.label}`;
}

function ericText({ ericAvailable, ericVersion }: SubmissionOverview): string {
    if (ericAvailable) {
        const version = ericVersionLabel(ericVersion);
        return version ? `${_('available')} · ${version}` : _('available');
    }
    return ericPlatformSupported()
        ? _('not available — set it up in the accounts view')
        : _('there is no ERiC for this architecture — upload the XML in Mein ELSTER');
}

export class BhAbsendenSection extends Gtk.Box {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhAbsendenSection',
                Template,
                InternalChildren: [
                    'waiting',
                    'loading',
                    'failed',
                    'eric_group',
                    'eric',
                    'eric_icon',
                    'eric_pill',
                    'without_eric',
                    'warning',
                    'forms',
                ],
            },
            this,
        );
    }

    declare private _waiting: Adw.PreferencesGroup;
    declare private _loading: Adw.ActionRow;
    declare private _failed: Adw.ActionRow;
    declare private _eric_group: Adw.PreferencesGroup;
    declare private _eric: Adw.ActionRow;
    declare private _eric_icon: Gtk.Image;
    declare private _eric_pill: BhStatusPill;
    declare private _without_eric: Adw.ActionRow;
    declare private _warning: BhEricWarningRow;
    declare private _forms: Gtk.Box;

    private readonly token = new LoadToken();

    constructor(
        private readonly entity: AppEntity,
        private readonly year: number,
        private readonly targets: readonly SubmissionTarget[],
    ) {
        super();
        void this.reload();
    }

    private async reload(): Promise<void> {
        const token = this.token.next();
        this.showLoaded(false);
        this._loading.set_visible(true);
        this._failed.set_visible(false);
        try {
            const data = await reads.absenden(this.entity, this.year, [...this.targets]);
            const sender = await sendingDevice(this.entity);
            if (token !== this.token.current) return;
            this.fillEric(data.overview, sender);
            this.fillForms(data, sender);
            this.showLoaded(true);
        } catch (err) {
            if (token !== this.token.current) return;
            console.error(`[app] Absenden-Übersicht: ${errorText(err)}`);
            this._loading.set_visible(false);
            this._failed.set_subtitle(errorText(err));
            this._failed.set_visible(true);
        }
    }

    private showLoaded(on: boolean): void {
        this._waiting.set_visible(!on);
        this._eric_group.set_visible(on);
        this._forms.set_visible(on);
    }

    private fillEric(overview: SubmissionOverview, sender: SendingDevice | null): void {
        const available = this.canSend(overview, sender);
        this._eric.set_subtitle(sender ? senderText(sender) : ericText(overview));
        this._eric_icon.set_from_icon_name(available ? 'object-select-symbolic' : 'dialog-warning-symbolic');
        this._eric_icon.set_css_classes([available ? 'success' : 'warning']);
        this._eric_pill.say(available ? 'success' : 'warning', available ? _('available') : _('not available'));
        this._without_eric.set_visible(!available);
        const warning = sender ? undefined : overview.ericWarnings[0];
        if (warning) this._warning.fill(warning, overview.ericBundled);
        this._warning.set_visible(warning !== undefined);
    }

    /** ERiC must be there where the return is sent from. */
    private canSend({ ericAvailable }: SubmissionOverview, sender: SendingDevice | null): boolean {
        return sender ? sender.eric?.available === true : ericAvailable;
    }

    private fillForms(
        { overview, warnings, hinweise }: { overview: SubmissionOverview; warnings: string[]; hinweise: YearHinweis[] },
        sender: SendingDevice | null,
    ): void {
        const reload = () => void this.reload();
        const actions = new AbsendenAktionen(
            this,
            this.entity,
            this.year,
            sender,
            overview.ericBundled,
            [...warnings, ...hinweise.map((h) => h.title)],
            reload,
        );
        clearChildren(this._forms);
        const ctx = { entity: this.entity, year: this.year, onChanged: reload };
        const first = vorAbgabeGroup(this, ctx, hinweise, warnings);
        if (first) {
            this._forms.append(first);
            applyScrollToHook(first, 'vor-abgabe');
        }
        for (const form of overview.forms)
            this._forms.append(new BhAbsendenFormGroup(form, actions, this.canSend(overview, sender)));
    }
}
