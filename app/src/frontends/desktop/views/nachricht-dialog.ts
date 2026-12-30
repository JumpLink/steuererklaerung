/**
 * <BhNachrichtDialog> — one message to the tax office, to read, check and send. What is shown here is what
 * goes out: a live send names the fingerprint of it, and the core refuses anything that changed since.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { TaxOfficeMessageResult, TaxOfficeMessageView } from '../../../core/actions/tax-office-messages.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { mayRun } from '../../../core/config/abilities.ts';
import {
    supplementLabel,
    suspensionLabel,
    taxOfficeMessageLabel,
} from '../../../core/elster/tax-office-message-label.ts';
import { deDate } from '../../../core/lib/format.ts';
import type { TaxOfficeMessageData } from '../../../core/presenters/tax-office-messages.ts';
import { keyringAvailable, lookupElsterPin, storeElsterPin } from '../data/elster-secret.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { reads } from '../read/index.ts';
import { showToast } from '../toast.ts';
import { phoneSizeDialog } from '../widgets/responsive.ts';
import { promptMessageSend, promptTestSend, type SendCredentials, type SendDefaults } from './absenden-dialog.ts';
import { ensurePrivacyAck } from './datenschutz-dialog.ts';
import { confirmDialog, errorDialog } from './dialogs.ts';
import { BhNachrichtFormDialog } from './nachricht-form-dialog.ts';
import Template from './nachricht-dialog.blp?template';
import { GroupRows } from './util.ts';

const row = (title: string, subtitle: string, css: string[] = []): Adw.ActionRow =>
    new Adw.ActionRow({ title, subtitle, use_markup: false, css_classes: css });

const kilobytes = (bytes: number): string => fmt(_('{n} kB'), { n: Math.ceil(bytes / 1000) });

function factsOf(m: TaxOfficeMessageView): [string, string | null | undefined | false][] {
    const { extendTo, byPerson, noticeDate, suspension, supplement, objectionTicket } = m.details;
    return [
        [_('Tax return'), `${m.filing} · ${m.entityName}`],
        [_('Sent'), m.sentAt && deDate(m.sentAt)],
        [_('Transfer ticket'), m.transferTicket],
        [_('More time until'), extendTo && deDate(extendTo)],
        [_('Who decides'), byPerson && _('a person')],
        [_('Date on the notice'), noticeDate && deDate(noticeDate)],
        [_('What it does'), supplement && supplementLabel(supplement)],
        [_('Payment until it is decided'), suspension && suspensionLabel(suspension)],
        [_('Transfer ticket of the objection'), objectionTicket],
        [_('Subject'), m.subject],
    ];
}

export class BhNachrichtDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhNachrichtDialog',
                Template,
                InternalChildren: [
                    'discard',
                    'edit',
                    'unclear',
                    'problems',
                    'facts',
                    'words',
                    'text',
                    'files',
                    'notes',
                    'way',
                    'check',
                    'send_test',
                    'send_live',
                ],
            },
            this,
        );
    }

    declare private _discard: Gtk.Button;
    declare private _edit: Gtk.Button;
    declare private _unclear: Adw.PreferencesGroup;
    declare private _problems: Adw.PreferencesGroup;
    declare private _facts: Adw.PreferencesGroup;
    declare private _words: Adw.PreferencesGroup;
    declare private _text: Gtk.Label;
    declare private _files: Adw.PreferencesGroup;
    declare private _notes: Adw.PreferencesGroup;
    declare private _way: Adw.PreferencesGroup;
    declare private _check: Gtk.Button;
    declare private _send_test: Gtk.Button;
    declare private _send_live: Gtk.Button;

    private readonly lists: Record<'problems' | 'facts' | 'files' | 'notes', GroupRows>;
    private opener: Gtk.Widget | null = null;

    /** Use {@link open}. */
    constructor(
        private data: TaxOfficeMessageData,
        private readonly changed: () => void,
    ) {
        super();
        this.lists = {
            problems: new GroupRows(this._problems),
            facts: new GroupRows(this._facts),
            files: new GroupRows(this._files),
            notes: new GroupRows(this._notes),
        };
        this.fill();
    }

    /** Read the message and show it. `changed` is called after everything that changed it. */
    static async open(parent: Gtk.Widget, id: string, changed: () => void): Promise<void> {
        try {
            const data = await reads.taxOfficeMessage(id);
            if (!data) throw new Error(fmt(_('There is no message “{id}”.'), { id }));
            const dialog = new BhNachrichtDialog(data, changed);
            dialog.opener = parent;
            phoneSizeDialog(dialog, 720, parent);
            dialog.present(parent);
        } catch (err) {
            await errorDialog(parent, _('Could not load'), errorText(err));
        }
    }

    private get message(): TaxOfficeMessageView {
        return this.data.message;
    }

    private fill(): void {
        const m = this.message;
        const draft = m.status === 'draft';
        this.set_title(taxOfficeMessageLabel(m.type));
        this._discard.set_visible(draft);
        this._edit.set_visible(draft);
        this._unclear.set_visible(m.status === 'submitting' && mayRun('settle_tax_office_message'));
        this._way.set_visible(draft);
        this.showList(
            'problems',
            m.problems.map((text) => row(text, '', ['error'])),
        );
        this.showList(
            'facts',
            factsOf(m).flatMap(([title, value]) => (value ? [row(title, value, ['property'])] : [])),
        );
        this._words.set_visible(Boolean(m.text));
        this._text.set_label(m.text ?? '');
        this.showList(
            'files',
            m.files.map((f) => row(f.name, kilobytes(f.size))),
        );
        this.showList(
            'notes',
            m.notes.map((text) => row('', text)),
        );
        this.offerWay();
    }

    private showList(which: keyof BhNachrichtDialog['lists'], rows: Adw.ActionRow[]): void {
        this.lists[which].fill(rows);
        this[`_${which}`].set_visible(rows.length > 0);
    }

    /** What can be done now, and why the rest cannot. */
    private offerWay(): void {
        const { ericAvailable, message } = this.data;
        const problem = message.problems.length > 0 ? _('Something is still missing') : null;
        const eric = problem ?? (ericAvailable ? null : _('ERiC not available'));
        const send = mayRun('send_tax_office_message') ? eric : _('Only in the app itself, not in a browser');
        this.offer(this._check, eric);
        this.offer(this._send_test, send);
        this.offer(this._send_live, send);
        // A tooltip is out of reach on a phone. What is missing has its own list above.
        this._way.set_description(problem ? null : send);
    }

    private offer(button: Gtk.Button, problem: string | null): void {
        button.set_sensitive(problem === null);
        button.set_tooltip_text(problem);
    }

    private _onEdit(): void {
        const start = { draft: this.message, filings: [] };
        new BhNachrichtFormDialog(start, () => void this.reload()).openOver(this.opener ?? this);
    }

    private async _onDiscard(): Promise<void> {
        const ok = await confirmDialog(this, {
            heading: _('Discard this draft?'),
            body: _('The attached documents stay where they are.'),
            confirmLabel: _('Discard'),
            destructive: true,
        });
        if (!ok) return;
        await this.run(_('Could not delete'), async () => {
            await runAction('remove_tax_office_message', { id: this.message.id }, { origin: 'desktop' });
            this.close();
            this.changed();
        });
    }

    private async _onCheck(): Promise<void> {
        await this.run(_('Validation failed'), async () => {
            const { ok, message } = (await runAction(
                'check_tax_office_message',
                { id: this.message.id },
                { origin: 'desktop' },
            )) as TaxOfficeMessageResult;
            await errorDialog(this, ok ? _('No problems found') : _('ERiC validation'), message);
        });
    }

    private async _onSendTest(): Promise<void> {
        await this.send('test', promptTestSend);
    }

    private async _onSendLive(): Promise<void> {
        await this.send('live', promptMessageSend);
    }

    private async send(
        mode: 'test' | 'live',
        prompt: (parent: Gtk.Widget, form: string, defaults: SendDefaults) => Promise<SendCredentials | null>,
    ): Promise<void> {
        const { id, entityId, type, filing, fingerprint } = this.message;
        if (!(await ensurePrivacyAck(this))) return; // licence § 5: before the first send
        const creds = await prompt(this, `${taxOfficeMessageLabel(type)}: ${filing}`, this.defaults());
        if (!creds) return;
        const { keystorePath, pin, savePin } = creds;
        await this.run(_('Sending failed'), async () => {
            const live = mode === 'live' ? { allowLive: true, fingerprint } : {};
            const { ok, message } = (await runAction(
                'send_tax_office_message',
                { id, mode, keystorePath, pin, ...live },
                { origin: 'desktop' },
            )) as TaxOfficeMessageResult;
            // Only a PIN that worked is kept.
            if (ok && savePin) storeElsterPin(entityId, pin);
            await errorDialog(this, ok ? _('Sent') : _('Not sent'), message);
        });
        await this.reload();
    }

    /** From a copy the main device sends, so there is only the PIN to enter. */
    private defaults(): SendDefaults {
        const { device, keystorePath, message } = this.data;
        if (device) return { canSavePin: false, mainDevice: device.name };
        const canSavePin = keyringAvailable();
        const pin = canSavePin ? (lookupElsterPin(message.entityId) ?? undefined) : undefined;
        return { keystorePath, pin, canSavePin };
    }

    private async _onArrived(): Promise<void> {
        await this.settle(true, _('Did the message arrive?'), _('It counts as sent from then on.'), _('It arrived'));
    }

    private async _onLost(): Promise<void> {
        await this.settle(
            false,
            _('Did the message not arrive?'),
            _('It is a draft again and can be sent once more. If it did arrive, the tax office gets it twice.'),
            _('It did not arrive'),
        );
    }

    private async settle(arrived: boolean, heading: string, body: string, confirmLabel: string): Promise<void> {
        if (!(await confirmDialog(this, { heading, body, confirmLabel }))) return;
        await this.run(_('Could not save'), async () => {
            await runAction('settle_tax_office_message', { id: this.message.id, arrived }, { origin: 'desktop' });
            showToast(_('Saved'));
        });
        await this.reload();
    }

    private async run(failed: string, action: () => Promise<void>): Promise<void> {
        this._way.set_sensitive(false);
        try {
            await action();
        } catch (err) {
            await errorDialog(this, failed, errorText(err));
        } finally {
            this._way.set_sensitive(true);
        }
    }

    private async reload(): Promise<void> {
        this.changed();
        try {
            const data = await reads.taxOfficeMessage(this.message.id);
            if (!data) return;
            this.data = data;
            this.fill();
        } catch (err) {
            await errorDialog(this, _('Could not load'), errorText(err));
        }
    }
}
