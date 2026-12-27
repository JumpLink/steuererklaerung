/**
 * What a person does with a return on its way to ELSTER: freeze it, check it, release it, send it as a test and
 * send it for good. Nothing is ever sent without the button in the dialog that asks for the PIN.
 *
 * On a device that holds a copy of the books the main device checks and sends; the dialog then asks for the PIN
 * only. Every write is followed by a reload, so that the section shows what is stored.
 */

import type Gtk from '@girs/gtk-4.0';

import { runAction } from '../../../core/commands/catalog/run.ts';
import { eur } from '../../../core/lib/format.ts';
import type { SendingDevice } from '../../../core/presenters/absenden.ts';
import {
    captureSnapshot,
    releaseSignoff,
    sendLive,
    sendTest,
    validateSnapshot,
    type FormSubmissionState,
} from '../data/submission.ts';
import { keyringAvailable, lookupElsterPin, storeElsterPin } from '../data/elster-secret.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';
import { currentOperator } from '../operator.ts';
import { _, _n, fmt } from '../i18n.ts';
import { reads } from '../read/index.ts';
import { showToast } from '../toast.ts';
import { promptLiveSend, promptRelease, promptTestSend, type SendDefaults } from './absenden-dialog.ts';
import { BhAbsendenErfolgDialog } from './absenden-erfolg-dialog.ts';
import { ensurePrivacyAck } from './datenschutz-dialog.ts';
import { errorDialog } from './dialogs.ts';
import { ericWarningMessage } from './eric-warning-row.ts';
import { savePruefblatt } from './pruefblatt.ts';
import { showSupportPrompt } from './support-dialog.ts';
import { saveFileViaDialog } from './datei-oeffnen.ts';

export class AbsendenAktionen {
    constructor(
        private readonly section: Gtk.Widget,
        private readonly entity: AppEntity,
        private readonly year: number,
        /** The main device, when this one holds a copy. */
        readonly sender: SendingDevice | null,
        readonly ericBundled: boolean,
        /** What is open before the submission: it is read once more there, and stops nothing. */
        private readonly open: readonly string[],
        private readonly reload: () => void,
    ) {}

    async saveCheckSheet(form: FormSubmissionState): Promise<void> {
        await savePruefblatt(this.section, form, this.entity, this.year, _('Check PDF not available'));
    }

    async saveXml({ title, period }: FormSubmissionState): Promise<void> {
        try {
            const { filename, bytes } = await reads.ustvaPortalXml(this.entity.id, this.year, period);
            saveFileViaDialog(this.section, filename, bytes, fmt(_('{form} XML'), { form: title }));
        } catch (err) {
            await errorDialog(this.section, _('XML not available'), errorText(err));
        }
    }

    async capture({ form, title, period }: FormSubmissionState): Promise<void> {
        await this.write(_('Snapshot failed'), async () => {
            await captureSnapshot(this.entity, this.year, form, period);
            showToast(fmt(_('Snapshot captured: {form}'), { form: title }));
        });
    }

    async validate({ form, title, period }: FormSubmissionState): Promise<void> {
        await this.write(_('Validation failed'), async () => {
            const result = await validateSnapshot(this.entity, this.year, form, period);
            if (!result.ok) return errorDialog(this.section, _('ERiC validation'), result.message);
            const done = fmt(_('Validated locally: {form}'), { form: title });
            showToast(result.hinweise ? `${done} ${_('(with ERiC notices)')}` : done);
        });
    }

    async release({ form, title, period }: FormSubmissionState): Promise<void> {
        const note = await promptRelease(this.section, title);
        if (note === null) return;
        await this.write(_('Release failed'), async () => {
            const { crossChecks } = await releaseSignoff(this.entity, this.year, form, {
                period,
                note: note || undefined,
                signedBy: currentOperator(),
            });
            const checks = crossChecks?.summary;
            if (!checks) showToast(fmt(_('Released: {form}'), { form: title }));
            else if (checks.clean)
                showToast(
                    fmt(_('Released — cross-checks clean ({ok} ok · {warn} warning).'), {
                        ok: checks.ok,
                        warn: checks.warn,
                    }),
                );
            else
                showToast(
                    fmt(
                        _n(
                            'Released — but {n} cross-check has an error; clear it before filing.',
                            'Released — but {n} cross-checks have errors; clear them before filing.',
                            checks.error,
                        ),
                        { n: checks.error },
                    ),
                    6,
                );
        });
    }

    async sendTest(form: FormSubmissionState): Promise<void> {
        if (!(await ensurePrivacyAck(this.section))) return; // licence § 5: before the first send
        const creds = await promptTestSend(this.section, form.title, this.sendDefaults(form));
        if (!creds) return;
        await this.write(_('Test submission failed'), async () => {
            const result = await sendTest(this.entity, this.year, form.form, creds, form.period, form.snapshot?.id);
            showToast(result.message, 6);
            if (!result.ok) return errorDialog(this.section, _('Test submission'), result.message);
            // Only a PIN that worked is kept.
            if (creds.savePin) storeElsterPin(this.entity.id, creds.pin);
        });
    }

    async sendLive(form: FormSubmissionState): Promise<void> {
        if (!(await ensurePrivacyAck(this.section))) return; // licence § 5: before the first send
        const creds = await promptLiveSend(
            this.section,
            form.title,
            this.sendDefaults(form),
            this.lastRead(form) || undefined,
        );
        if (!creds) return;
        await this.write(_('Live submission failed'), async () => {
            const result = await sendLive(this.entity, this.year, form.form, creds, form.period, form.snapshot?.id);
            if (!result.ok) return errorDialog(this.section, _('Live submission'), result.message);
            if (creds.savePin) storeElsterPin(this.entity.id, creds.pin);
            void this.thank(form.title, result.transferticket);
        });
    }

    /** What to read once more before the step nobody can take back: the result and what is still open. */
    private lastRead({ snapshot }: FormSubmissionState): string {
        const headline = (snapshot?.figures as { headline?: Record<string, number> } | null)?.headline;
        const refund = headline?.erstattung;
        const result =
            typeof refund === 'number'
                ? [`${refund >= 0 ? _('Refund') : _('Additional payment')}: ${eur(Math.abs(refund))}`]
                : [];
        return [...result, ...this.open.map((text) => `⚠ ${text}`)].join('\n');
    }

    /** The app asks for support once a year, and only after the confirmation was read. */
    private async thank(form: string, ticket: string | null | undefined): Promise<void> {
        await new BhAbsendenErfolgDialog().tell(this.section, form, ticket);
        const claimed = await runAction('claim_support_prompt', { year: this.year }, { origin: 'desktop' });
        if (claimed) void showSupportPrompt(this.section);
    }

    /** From a copy the main device sends, so there is only the PIN to enter. */
    private sendDefaults({ ericWarnings }: FormSubmissionState): SendDefaults {
        if (this.sender) return { canSavePin: false, mainDevice: this.sender.name };
        const canSavePin = keyringAvailable();
        return {
            keystorePath: this.entity.elster?.keystore_path,
            pin: canSavePin ? (lookupElsterPin(this.entity.id) ?? undefined) : undefined,
            canSavePin,
            ericNotices: ericWarnings.map((w) => ericWarningMessage(w, this.ericBundled)),
        };
    }

    private async write(failed: string, run: () => Promise<void>): Promise<void> {
        try {
            await run();
        } catch (err) {
            await errorDialog(this.section, failed, errorText(err));
        }
        this.reload();
    }
}
