/**
 * The welcome — what a new person sees before the app asks them for anything.
 *
 * It explains, it does not configure. Five short pages, every one of them skippable:
 *
 *   1. What this is — local data, every connection optional.
 *   2. Before you start — an early, AI-written version, no tax advice; check before you send, and
 *      report what goes wrong.
 *   3. Demo or own data — plus a way out for someone who already HAS a `steuererklaerung.json`
 *      and only needs to know where to put it.
 *   4. Optional connections (own data only) — what exists, and that it waits in the Settings.
 *   5. The AI assistant — an explicit yes or no, with what that means for the data.
 *
 * The welcome never writes the manifest. "Own data" ends by handing over to the existing setup
 * assistant ({@link BhSetupAssistant}), which is the one place a configuration is created; a second
 * writer here would be a second truth about how an entity is born. What the welcome DOES write is
 * the per-user settings file: the choices when the person finishes, and that they put it off when
 * they press „Later". A put-off welcome does not come back on launch — the setup banner names what
 * is still missing instead, and the menu reopens the welcome at any time.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { can } from '../../../core/config/abilities.ts';
import { assistantOffered } from '../../../core/config/assistant-offered.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { ISSUES_URL } from '../constants.ts';
import { appState } from '../data/app-state.ts';
import { errorText } from '../error-text.ts';
import { showToast } from '../toast.ts';
import { assistantPrivacyShort } from './assistant-privacy.ts';
import { BhAssistentDatenschutzDialog } from './assistent-datenschutz-dialog.ts';
import { _ } from '../i18n.ts';
import { onNarrow } from '../widgets/narrow.ts';
import { openFolderOf, windowOf } from './datei-oeffnen.ts';
import { markup } from './util.ts';
import Template from './welcome.blp?template';

/** What the person chose, handed to the window, which owns restarts and the setup assistant. */
export type WelcomeChoice = 'demo' | 'own' | 'existing' | 'device';

export class BhWelcome extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhWelcome',
                Template,
                InternalChildren: [
                    'nav',
                    'data_row',
                    'demo_row',
                    'device_row',
                    'existing_row',
                    'location_row',
                    'assistant_row',
                    'connections_button',
                    'ai_group',
                    'ai_row',
                    'finish_button',
                ],
            },
            this,
        );
    }

    declare private _nav: Adw.NavigationView;
    declare private _data_row: Adw.ActionRow;
    declare private _demo_row: Adw.ActionRow;
    declare private _device_row: Adw.ActionRow;
    declare private _existing_row: Adw.ActionRow;
    declare private _location_row: Adw.ActionRow;
    declare private _assistant_row: Adw.ActionRow;
    declare private _connections_button: Gtk.Button;
    declare private _ai_group: Adw.PreferencesGroup;
    declare private _ai_row: Adw.SwitchRow;
    declare private _finish_button: Gtk.Button;

    private choice: WelcomeChoice = 'own';
    private readonly onFinish: (choice: WelcomeChoice) => void;
    private readonly onLater?: () => void;

    constructor(
        onFinish: (choice: WelcomeChoice) => void,
        onLater: (() => void) | undefined,
        narrowSource: Gtk.Widget,
    ) {
        super();
        this.onFinish = onFinish;
        this.onLater = onLater;
        const { ownManifestPath, demoAvailable: hasDemo, assistant } = appState();
        this._location_row.set_subtitle(markup(ownManifestPath));

        this._demo_row.set_sensitive(hasDemo);
        this._demo_row.set_subtitle(
            hasDemo
                ? _('A fictional business with sample transactions — nothing of yours is touched.')
                : _('This installation ships no demo data.'),
        );

        this._device_row.set_visible(can('pairing'));
        if (!can('folders')) {
            this._data_row.set_subtitle(_('Configuration, transactions and receipts are kept in this app.'));
        }
        // Where no folder can be opened, no file can be put there either.
        this._existing_row.set_visible(can('folders'));
        this._assistant_row.set_visible(assistantOffered());
        // Without the AI page the connections are the last step, so their button is the one that finishes.
        this._connections_button.set_label(assistantOffered() ? _('Next') : this.finishLabel());
        this._ai_group.set_description(
            `${_(
                'Ask questions about your bookings and documents in your own words, and let the assistant enter ' +
                    'things for you. It is optional: without it, every function of the app still works.',
            )}\n\n${assistantPrivacyShort()}`,
        );
        // Opt-in: an answer given before counts, otherwise the switch starts off.
        this._ai_row.set_active(assistant.answer);

        // The whole sheet on a phone, not the height of the content: the page about the AI assistant asks for a
        // consent, and what it says about the data has to be readable beside the switch.
        onNarrow(this, (narrow) => this.set_content_height(narrow ? 720 : 620), narrowSource);
        this.applyStartPageHook();
    }

    /** `STEUER_APP_WELCOME_PAGE=notice|data|connections|ai` — the screenshot hook, as in the setup assistant. */
    private applyStartPageHook(): void {
        const page = globalThis.process?.env?.STEUER_APP_WELCOME_PAGE;
        if (page === 'notice' || page === 'data' || page === 'connections') this._nav.push_by_tag(page);
        else if (page === 'ai' && assistantOffered()) this.showAi();
    }

    // ── From page to page ─────────────────────────────────────────────────────────────────────

    private _onNotice(): void {
        this._nav.push_by_tag('notice');
    }

    private _onData(): void {
        this._nav.push_by_tag('data');
    }

    private _onDemo(): void {
        this.choice = 'demo';
        this._onConnectionsDone();
    }

    private _onOwnData(): void {
        this.choice = 'own';
        this._nav.push_by_tag('connections');
    }

    private _onOtherDevice(): void {
        this.choice = 'device';
        this._onFinish();
    }

    private _onExisting(): void {
        this._nav.push_by_tag('existing');
    }

    private _onRestart(): void {
        this.choice = 'existing';
        this._onFinish();
    }

    private _onConnectionsDone(): void {
        if (assistantOffered()) this.showAi();
        else this._onFinish();
    }

    private showAi(): void {
        this._finish_button.set_label(this.finishLabel());
        this._nav.push_by_tag('ai');
    }

    private finishLabel(): string {
        return this.choice === 'demo' ? _('Start the demo') : _('Set up my data');
    }

    // ── What the buttons do ───────────────────────────────────────────────────────────────────

    private _onReport(): void {
        new Gtk.UriLauncher({ uri: ISSUES_URL }).launch(windowOf(this), null, () => {});
    }

    private _onPrivacy(): void {
        new BhAssistentDatenschutzDialog().present(this);
    }

    private _onOpenFolder(): void {
        openFolderOf(this, appState().ownManifestPath);
    }

    private _onFinish(): void {
        void this.finish();
    }

    /** The window reads the settings next, so it hears of the choice when they are written. */
    private async finish(): Promise<void> {
        this.set_sensitive(false);
        await this.remember({
            welcomeCompleted: true,
            // Never written when the build does not offer the assistant: an existing `true` stays
            // as the person left it and takes effect again the day it is offered.
            // Nor when the person took a way that does not pass the AI page.
            ...(assistantOffered() && this.choice !== 'existing' && this.choice !== 'device'
                ? { aiAssistant: this._ai_row.get_active() }
                : {}),
        });
        this.close();
        this.onFinish(this.choice);
    }

    private _onLater(): void {
        void this.putOff();
    }

    private async putOff(): Promise<void> {
        this.set_sensitive(false);
        if (!appState().welcome.completed) await this.remember({ welcomeDeferred: true });
        this.close();
        this.onLater?.();
    }

    /** Settings that cannot be written must not keep the person in here. */
    private async remember(patch: Record<string, unknown>): Promise<void> {
        try {
            await runAction('patch_user_settings', { patch }, { origin: 'desktop' });
        } catch (err) {
            showToast(errorText(err), 6);
        }
    }
}
