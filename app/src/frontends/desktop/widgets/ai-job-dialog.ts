/**
 * <BhAiJobDialog> — a reusable runner for one-shot AI document jobs.
 *
 * Used for invoice-field extraction, document classification and metadata review.
 * The dialog shows a loading state with a cancel button, then a result summary.
 * Cancelling stops the in-flight AI call and surfaces the catalogue's cancelled
 * message as a toast rather than an error page. Documents already processed keep
 * their changes when the job is cancelled.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { AiJobError } from '../../../core/clients/llm/job-error.ts';
import { _ } from '../i18n.ts';
import { showToast } from '../toast.ts';
import { markup } from '../views/markup.ts';
import Template from './ai-job-dialog.blp?template';
import { phoneSizeDialog } from './responsive.ts';

export interface AiJobResult {
    /** Short human-readable summary lines shown on the result page. */
    summary: string[];
}

export interface AiJobSpec<T extends AiJobResult> {
    /** Dialog title, also used for the header bar. */
    title: string;
    /** One-line description of what the AI is doing while the spinner runs. */
    loadingDescription: string;
    /** Hint about what cancellation means for already-processed documents. */
    safeHint?: string;
    /** Run the job. Receives the abort signal the cancel button controls. */
    run(signal: AbortSignal): Promise<T>;
}

export class BhAiJobDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhAiJobDialog',
                Template,
                InternalChildren: ['stack', 'description', 'safe_hint', 'cancel_button', 'error_page', 'result'],
            },
            this,
        );
    }

    declare private _stack: Gtk.Stack;
    declare private _description: Gtk.Label;
    declare private _safe_hint: Gtk.Label;
    declare private _cancel_button: Gtk.Button;
    declare private _error_page: Adw.StatusPage;
    declare private _result: Gtk.Label;

    private controller: AbortController | null = null;
    private ended = false;

    openOver<T extends AiJobResult>(parent: Gtk.Widget, spec: AiJobSpec<T>): void {
        this.set_title(spec.title);
        this._description.set_label(spec.loadingDescription);
        this._safe_hint.set_label(spec.safeHint ?? '');
        this._safe_hint.set_visible(Boolean(spec.safeHint));
        this._cancel_button.set_sensitive(true);
        this._stack.set_visible_child_name('loading');
        this.ended = false;
        this.present(parent);
        phoneSizeDialog(this, 360, parent);
        this.start(spec);
    }

    private start<T extends AiJobResult>(spec: AiJobSpec<T>): void {
        this.controller?.abort();
        const controller = new AbortController();
        this.controller = controller;
        Promise.resolve()
            .then(() => spec.run(controller.signal))
            .then((result) => this.onSuccess(result))
            .catch((err: unknown) => this.onError(err));
    }

    /** End the job once. False when it had ended before. */
    private end(): boolean {
        if (this.ended) return false;
        this.ended = true;
        this._cancel_button.set_sensitive(false);
        return true;
    }

    private onSuccess(result: AiJobResult): void {
        if (!this.end()) return;
        this._result.set_label(result.summary.join('\n'));
        this._stack.set_visible_child_name('result');
    }

    private onError(err: unknown): void {
        if (!this.end()) return;
        if (err instanceof AiJobError && err.kind === 'cancelled') {
            this.close();
            showToast(_('The AI task was cancelled.'));
            return;
        }
        this._error_page.set_description(markup(err instanceof Error ? err.message : String(err)));
        this._stack.set_visible_child_name('error');
    }

    private _onCancel(): void {
        this._onClosed();
        this.close();
    }

    private _onClosed(): void {
        if (this.end()) this.controller?.abort();
    }

    private _onClose(): void {
        this.close();
    }
}
