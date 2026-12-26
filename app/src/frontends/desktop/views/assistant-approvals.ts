/**
 * The assistant's approval requests in the app (ADR 0008). The MCP child touches a signal file for
 * every new request; a `Gio.FileMonitor` on it wakes this controller, which toasts and opens the
 * dialog on request.
 *
 *   - a generic request shows the tool and its arguments, with Reject as the default answer;
 *   - a submission shows the summary the assistant's request stored, then asks the keystore PIN
 *     ITSELF and sends. The PIN goes from the entry row into one call and nowhere else;
 *   - a bank fetch shows the operation, the account and the period, and on confirmation RUNS the
 *     call here: the bank's TAN is answered inside that one call (the TAN dialog of
 *     `fints-interaction.ts`), so this app, not the agent, has to make it.
 *
 * GJS-GUI → headless not verifiable; build-verified. The queue, the completion and the refusals
 * are covered by `tests/unit/assistant/approvals*.test.ts`.
 */

import Adw from '@girs/adw-1';
import Gio from '@girs/gio-2.0';
import Gtk from '@girs/gtk-4.0';
import Pango from '@girs/pango-1.0';

import type { ApprovalRecord } from '@steuererklaerung/store';

import { approvalArgsText, approvalSignalPath, pendingApprovals } from '../../../core/actions/assistant/approvals.ts';
import { wordsForWrite } from '../../../core/actions/assistant/tool-words.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import {
    completeSubmissionApproval,
    type SubmissionDetails,
} from '../../../core/actions/assistant/submission-request.ts';
import { executeBankRequest, type BankDetails } from '../../../core/actions/assistant/bank-request.ts';
import { resolveEntityElster } from '../../../core/config/accessors.ts';
import { _, fmt } from '../i18n.ts';
import { showActionToast, showToast } from '../toast.ts';
import { promptLiveSend, promptTestSend } from './absenden-dialog.ts';

/** The arguments in a box of their own: long ones scroll, none are cut off. */
export function argumentsBox(args: unknown): Gtk.Widget {
    const label = new Gtk.Label({
        label: approvalArgsText(args),
        xalign: 0,
        yalign: 0,
        wrap: true,
        wrap_mode: Pango.WrapMode.WORD_CHAR,
        css_classes: ['monospace', 'caption'],
        margin_top: 12,
        margin_bottom: 12,
        margin_start: 12,
        margin_end: 12,
    });
    return new Gtk.ScrolledWindow({
        child: label,
        focusable: true,
        hscrollbar_policy: Gtk.PolicyType.NEVER,
        overlay_scrolling: false,
        propagate_natural_height: true,
        max_content_height: 320,
        css_classes: ['card'],
    });
}

/** The figures and flags the person reads before sending. */
export function submissionSummary(d: SubmissionDetails): string {
    const lines = [fmt(_('{form} {year} for {entity}'), { form: d.title, year: String(d.year), entity: d.entity })];
    lines.push(d.mode === 'live' ? _('Binding transmission.') : _('Test transmission, discarded by ELSTER.'));
    for (const [key, value] of Object.entries(d.headline)) lines.push(`${key}: ${value}`);
    for (const w of d.ericWarnings) lines.push(w);
    return lines.join('\n');
}

/** What the person reads before the app calls the bank. */
export function bankSummary(d: BankDetails): string {
    const lines: string[] = [];
    switch (d.operation) {
        case 'balance':
            lines.push(_('Fetch the balance'));
            break;
        case 'transactions':
            lines.push(_('Fetch the transactions'));
            break;
        case 'sync':
            lines.push(_('Synchronize with the bank'));
            break;
    }
    lines.push(fmt(_('Bank connection: {account}'), { account: d.account }));
    if (d.accountNumber) lines.push(fmt(_('Account: {number}'), { number: d.accountNumber }));
    if (d.operation === 'transactions') {
        lines.push(
            d.from || d.to
                ? fmt(_('Period: {from} to {to}'), { from: d.from ?? '…', to: d.to ?? '…' })
                : _('Period: everything the bank offers'),
        );
    }
    lines.push(_('The bank may ask for a TAN.'));
    return lines.join('\n');
}

export class AssistantApprovals {
    private monitor: Gio.FileMonitor | null = null;
    private readonly announced = new Set<string>();
    private open = false;

    constructor(private readonly parent: Gtk.Widget) {}

    start(): void {
        try {
            this.monitor = Gio.File.new_for_path(approvalSignalPath()).monitor_file(Gio.FileMonitorFlags.NONE, null);
            this.monitor.connect('changed', () => this.announce());
        } catch (err) {
            console.error(`[approvals] not watching: ${err instanceof Error ? err.message : err}`);
        }
        this.announce();
    }

    stop(): void {
        this.monitor?.cancel();
        this.monitor = null;
    }

    private announce(): void {
        let fresh: ApprovalRecord[];
        try {
            fresh = pendingApprovals().filter((r) => !this.announced.has(r.id));
        } catch (err) {
            console.error(`[approvals] queue not read: ${err instanceof Error ? err.message : err}`);
            return;
        }
        if (fresh.length === 0) return;
        for (const r of fresh) this.announced.add(r.id);
        showActionToast(_('The assistant asks for approval'), _('Review'), () => void this.review());
    }

    /** Walk through the pending requests one at a time. */
    async review(): Promise<void> {
        if (this.open) return;
        this.open = true;
        try {
            for (const record of pendingApprovals()) {
                const done =
                    record.kind === 'submission'
                        ? await this.askSubmission(record)
                        : record.kind === 'bank'
                          ? await this.askBank(record)
                          : await this.askGeneric(record);
                if (!done) break;
            }
        } finally {
            this.open = false;
        }
    }

    private choose(
        heading: string,
        body: string,
        approve: { label: string; destructive: boolean },
        extra: Gtk.Widget | null = null,
    ): Promise<string> {
        const dlg = new Adw.AlertDialog({ heading, body, extra_child: extra });
        dlg.add_response('later', _('Later'));
        dlg.add_response('reject', _('Reject'));
        dlg.add_response('approve', approve.label);
        dlg.set_response_appearance(
            'approve',
            approve.destructive ? Adw.ResponseAppearance.DESTRUCTIVE : Adw.ResponseAppearance.SUGGESTED,
        );
        dlg.set_close_response('later');
        dlg.set_default_response('reject');
        return new Promise((resolve) => {
            dlg.choose(this.parent, null, (_s, res) => {
                try {
                    resolve(dlg.choose_finish(res));
                } catch {
                    resolve('later');
                }
            });
        });
    }

    private async askGeneric(record: ApprovalRecord): Promise<boolean> {
        const answer = await this.choose(
            _('The assistant asks for approval'),
            wordsForWrite(record.tool) ?? record.summary,
            { label: _('Approve'), destructive: false },
            argumentsBox(record.args),
        );
        if (answer === 'later') return false;
        await runAction(
            'decide_approval_request',
            { id: record.id, decision: answer === 'approve' ? 'approved' : 'rejected' },
            { origin: 'desktop' },
        );
        return true;
    }

    private async askSubmission(record: ApprovalRecord): Promise<boolean> {
        const d = record.details as SubmissionDetails;
        const answer = await this.choose(_('The assistant asks to submit to ELSTER'), submissionSummary(d), {
            label: _('Continue…'),
            destructive: true,
        });
        if (answer === 'later') return false;
        if (answer === 'reject') {
            await runAction('decide_approval_request', { id: record.id, decision: 'rejected' }, { origin: 'desktop' });
            return true;
        }
        const defaults = { keystorePath: resolveEntityElster(d.entity)?.keystore_path, canSavePin: false };
        const creds =
            d.mode === 'live'
                ? await promptLiveSend(this.parent, d.title, defaults, submissionSummary(d))
                : await promptTestSend(this.parent, d.title, defaults);
        if (!creds?.keystorePath) return false;
        const result = await completeSubmissionApproval(record.id, {
            keystorePath: creds.keystorePath,
            pin: creds.pin,
        });
        showToast(result.ok ? _('Sent to ELSTER.') : fmt(_('Not sent: {reason}'), { reason: result.message }), 6);
        return true;
    }

    private async askBank(record: ApprovalRecord): Promise<boolean> {
        const d = record.details as BankDetails;
        const answer = await this.choose(_('The assistant asks to call the bank'), bankSummary(d), {
            label: _('Call the bank'),
            destructive: false,
        });
        if (answer === 'later') return false;
        if (answer === 'reject') {
            await runAction('decide_approval_request', { id: record.id, decision: 'rejected' }, { origin: 'desktop' });
            return true;
        }
        showToast(_('Calling the bank …'), 4);
        const outcome = await executeBankRequest(record.id);
        showToast(
            outcome.ok ? _('The bank answered.') : fmt(_('Bank call failed: {reason}'), { reason: outcome.message }),
            6,
        );
        return true;
    }
}
