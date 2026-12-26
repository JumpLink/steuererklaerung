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

import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import Adw from '@girs/adw-1';
import Gio from '@girs/gio-2.0';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { demoAvailable, isDemoMode } from '../../../core/config/demo.ts';
import { assistantOffered, getManifestPath } from '../../../core/config/index.ts';
import { loadUserSettings } from '../../../core/config/user-settings.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { defaultManifestPath } from '../../../core/paths.ts';
import { ISSUES_URL } from '../constants.ts';
import { assistantPrivacyShort, presentAssistantPrivacy } from './assistant-privacy.ts';
import { _, fmt } from '../i18n.ts';
import { onNarrow } from '../widgets/narrow.ts';
import { markup } from './util.ts';

/** What the person chose, handed to the window, which owns restarts and the setup assistant. */
export type WelcomeChoice = 'demo' | 'own' | 'existing' | 'device';

export class BhWelcome extends Adw.Dialog {
    static {
        GObject.registerClass({ GTypeName: 'BhWelcome' }, this);
    }

    private readonly nav = new Adw.NavigationView();
    private choice: WelcomeChoice = 'own';
    private ai: boolean;
    private readonly onFinish: (choice: WelcomeChoice) => void;
    private readonly onLater?: () => void;
    private readonly narrowSource: Gtk.Widget;

    constructor(
        onFinish: (choice: WelcomeChoice) => void,
        onLater: (() => void) | undefined,
        narrowSource: Gtk.Widget,
    ) {
        super();
        this.onFinish = onFinish;
        this.onLater = onLater;
        this.narrowSource = narrowSource;
        // Opt-in: an answer given before counts, otherwise the switch starts off.
        this.ai = loadUserSettings().aiAssistant ?? false;
        this.set_title(_('Welcome'));
        this.set_content_width(560);
        this.set_content_height(620);
        this.set_child(this.nav);
        // The whole sheet on a phone, not the height of the content: the page about the AI assistant asks for a
        // consent, and what it says about the data has to be readable beside the switch.
        onNarrow(this, (narrow) => this.set_content_height(narrow ? 720 : 620), this.narrowSource);
        this.nav.push(this.pageIntro());
        this.applyStartPageHook();
    }

    /** `STEUER_APP_WELCOME_PAGE=notice|data|connections|ai` — the screenshot hook, as in the setup assistant. */
    private applyStartPageHook(): void {
        const page = globalThis.process?.env?.STEUER_APP_WELCOME_PAGE;
        if (page === 'notice') this.nav.push(this.pageNotice());
        else if (page === 'data') this.nav.push(this.pageData());
        else if (page === 'connections') this.nav.push(this.pageConnections());
        else if (page === 'ai' && assistantOffered()) this.nav.push(this.pageAi());
    }

    // ── Page shell ────────────────────────────────────────────────────────────────────────────

    private wizardPage(
        tag: string,
        title: string,
        body: Gtk.Widget,
        primary?: { label: string; run: () => void },
    ): Adw.NavigationPage {
        const toolbar = new Adw.ToolbarView();
        toolbar.add_top_bar(new Adw.HeaderBar());

        const scroller = new Gtk.ScrolledWindow({ hexpand: true, vexpand: true });
        scroller.set_child(body);
        toolbar.set_content(scroller);

        // Wraps: side by side, two long labels are wider than a phone.
        const bottom = new Adw.WrapBox({
            align: 1,
            childSpacing: 8,
            lineSpacing: 8,
            marginTop: 10,
            marginBottom: 12,
            marginStart: 12,
            marginEnd: 12,
        });
        // „Later" on every page: no choice is saved, only that the welcome was put off.
        const later = new Gtk.Button({ label: _('Later') });
        later.add_css_class('pill');
        later.connect('clicked', () => this.later());
        bottom.append(later);
        if (primary) {
            const button = new Gtk.Button({ label: primary.label });
            button.add_css_class('suggested-action');
            button.add_css_class('pill');
            button.connect('clicked', primary.run);
            bottom.append(button);
        }
        toolbar.add_bottom_bar(bottom);

        const page = new Adw.NavigationPage({ title, child: toolbar });
        page.set_tag(tag);
        return page;
    }

    // ── 1 · What this is ──────────────────────────────────────────────────────────────────────

    private pageIntro(): Adw.NavigationPage {
        const box = this.formColumn();
        box.append(
            new Adw.StatusPage({
                iconName: 'accessories-calculator-symbolic',
                title: _('Welcome to Steuererklärung'),
                description: markup(
                    _(
                        'Prepare your profit-and-loss statement, VAT and income tax from your bank ' +
                            'transactions and receipts.',
                    ),
                ),
            }),
        );
        const facts = new Adw.PreferencesGroup();
        facts.add(
            this.infoRow(
                'drive-harddisk-symbolic',
                _('Your data stays on this computer'),
                _('Configuration, transactions and receipts are ordinary files in your home folder.'),
            ),
        );
        facts.add(
            this.infoRow(
                'network-transmit-receive-symbolic',
                _('Connections are optional'),
                _('Qonto, Paperless-ngx, online banking, AI and ELSTER validation only when you set them up.'),
            ),
        );
        box.append(facts);
        return this.wizardPage('intro', _('Welcome'), box, {
            label: _('Next'),
            run: () => this.nav.push(this.pageNotice()),
        });
    }

    // ── 2 · Before you start ───────────────────────────────────────────────────────────────────

    private pageNotice(): Adw.NavigationPage {
        const box = this.formColumn();
        const facts = new Adw.PreferencesGroup({ title: _('Before you start') });
        facts.add(
            this.infoRow(
                'dialog-information-symbolic',
                _('An early version'),
                _("Version 0.x, open source, built for its author's own tax returns and tested only on those so far."),
            ),
        );
        facts.add(
            this.infoRow(
                'starred-symbolic',
                _('Not made by a tax adviser'),
                _(
                    'The tax rules come from cited legal sources, worked out with AI; most of the code is ' +
                        'written by AI. Mistakes are possible.',
                ),
            ),
        );
        facts.add(
            this.infoRow(
                'object-select-symbolic',
                _('Check before you send'),
                _('Figures are estimates until ELSTER has validated them. Check every return yourself.'),
            ),
        );
        const feedback = this.infoRow(
            'mail-send-symbolic',
            _('Your feedback counts'),
            _('Report errors or missing cases. This is how the app gets better.'),
        );
        const report = new Gtk.Button({ label: _('Report a problem'), valign: Gtk.Align.CENTER });
        report.connect('clicked', () => {
            const root = this.get_root();
            new Gtk.UriLauncher({ uri: ISSUES_URL }).launch(root instanceof Gtk.Window ? root : null, null, () => {});
        });
        feedback.add_suffix(report);
        facts.add(feedback);
        box.append(facts);
        return this.wizardPage('notice', _('Please note'), box, {
            label: _('Understood'),
            run: () => this.nav.push(this.pageData()),
        });
    }

    // ── 3 · Demo or own data ──────────────────────────────────────────────────────────────────

    private pageData(): Adw.NavigationPage {
        const box = this.formColumn();
        const group = new Adw.PreferencesGroup({
            title: _('How do you want to start?'),
            description: _('Demo and own data are kept strictly apart. You can switch later in the Settings.'),
        });
        const hasDemo = demoAvailable();
        const demoRow = this.choiceRow(
            'applications-games-symbolic',
            _('Try the demo'),
            hasDemo
                ? _('A fictional business with sample transactions — nothing of yours is touched.')
                : _('This installation ships no demo data.'),
            () => {
                this.choice = 'demo';
                this.nav.push(this.pageAi());
            },
        );
        demoRow.set_sensitive(hasDemo);
        group.add(demoRow);
        group.add(
            this.choiceRow(
                'avatar-default-symbolic',
                _('Use my own data'),
                _('Set up your business or private tax return in a few steps.'),
                () => {
                    this.choice = 'own';
                    this.nav.push(this.pageConnections());
                },
            ),
        );
        group.add(
            this.choiceRow(
                'computer-symbolic',
                _('I already use the app on another device'),
                _('Pair the two and use the same data here.'),
                () => {
                    this.choice = 'device';
                    this.finish();
                },
            ),
        );
        group.add(
            this.choiceRow(
                'document-open-symbolic',
                _('I already have a steuererklaerung.json'),
                _('Show where the app looks for it.'),
                () => this.nav.push(this.pageExisting()),
            ),
        );
        box.append(group);
        return this.wizardPage('data', _('Your data'), box);
    }

    /** Where an existing configuration belongs — the one path the app reads in own-data mode. */
    private pageExisting(): Adw.NavigationPage {
        const box = this.formColumn();
        // In demo mode getManifestPath() names the demo workspace, which is not where a person's
        // own file goes.
        const path = isDemoMode() ? defaultManifestPath() : getManifestPath();
        const group = new Adw.PreferencesGroup({
            title: _('Existing configuration'),
            description: _(
                'Copy your steuererklaerung.json (or the older buchhaltung.json) to this place, then ' +
                    'restart the app. Your transactions and receipts stay where the file says they are.',
            ),
        });
        const row = new Adw.ActionRow({ title: _('Expected location'), subtitle: markup(path) });
        row.add_css_class('property');
        const open = new Gtk.Button({
            iconName: 'folder-open-symbolic',
            tooltipText: _('Open folder'),
            valign: Gtk.Align.CENTER,
        });
        open.add_css_class('flat');
        open.connect('clicked', () => this.openFolder(dirname(path)));
        row.add_suffix(open);
        group.add(row);
        box.append(group);
        return this.wizardPage('existing', _('Existing configuration'), box, {
            label: _('Restart now'),
            run: () => {
                this.choice = 'existing';
                this.finish();
            },
        });
    }

    // ── 4 · Optional connections ──────────────────────────────────────────────────────────────

    private pageConnections(): Adw.NavigationPage {
        const box = this.formColumn();
        const group = new Adw.PreferencesGroup({
            title: _('Optional connections'),
            description: _('None of them is needed to start. Set them up later in the Settings, whenever you like.'),
        });
        group.add(this.infoRow('network-workgroup-symbolic', 'Qonto', _('Fetch business account transactions')));
        group.add(
            this.infoRow('folder-documents-symbolic', 'Paperless-ngx', _('Use receipts from your document archive')),
        );
        group.add(this.infoRow('network-server-symbolic', 'FinTS', _('Online banking with German banks')));
        if (assistantOffered())
            group.add(
                this.infoRow('starred-symbolic', _('AI assistant'), _('Answers questions and enters things for you')),
            );
        group.add(
            this.infoRow('object-select-symbolic', 'ERiC', _('Validate returns with the official ELSTER library')),
        );
        box.append(group);
        // Without the AI page this is the last step, so its button is the one that finishes.
        return this.wizardPage(
            'connections',
            _('Connections'),
            box,
            assistantOffered()
                ? { label: _('Next'), run: () => this.nav.push(this.pageAi()) }
                : { label: this.finishLabel(), run: () => this.finish() },
        );
    }

    // ── 5 · AI ────────────────────────────────────────────────────────────────────────────────

    private pageAi(): Adw.NavigationPage {
        const box = this.formColumn();
        const group = new Adw.PreferencesGroup({
            title: _('AI assistant'),
            description: `${_(
                'Ask questions about your bookings and documents in your own words, and let the assistant enter ' +
                    'things for you. It is optional: without it, every function of the app still works.',
            )}\n\n${assistantPrivacyShort()}`,
        });
        const toggle = new Adw.SwitchRow({
            title: _('Use the assistant'),
            subtitle: _('You connect an AI provider when you open it for the first time'),
            active: this.ai,
        });
        toggle.connect('notify::active', () => {
            this.ai = toggle.get_active();
        });
        group.add(toggle);
        const more = new Adw.ButtonRow({ title: _('What is sent?') });
        more.connect('activated', () => presentAssistantPrivacy(this));
        group.add(more);
        box.append(group);
        return this.wizardPage('ai', _('AI assistant'), box, {
            label: this.finishLabel(),
            run: () => this.finish(),
        });
    }

    private finishLabel(): string {
        return this.choice === 'demo' ? _('Start the demo') : _('Set up my data');
    }

    // ── Finishing ─────────────────────────────────────────────────────────────────────────────

    private finish(): void {
        void runAction(
            'patch_user_settings',
            {
                patch: {
                    welcomeCompleted: true,
                    // Never written when the build does not offer the assistant: an existing `true` stays
                    // as the person left it and takes effect again the day it is offered.
                    // Nor when the person took a way that does not pass the AI page.
                    ...(assistantOffered() && this.choice !== 'existing' && this.choice !== 'device'
                        ? { aiAssistant: this.ai }
                        : {}),
                },
            },
            { origin: 'desktop' },
        );
        this.close();
        this.onFinish(this.choice);
    }

    private later(): void {
        if (!loadUserSettings().welcomeCompleted) {
            void runAction('patch_user_settings', { patch: { welcomeDeferred: true } }, { origin: 'desktop' });
        }
        this.close();
        this.onLater?.();
    }

    private openFolder(dir: string): void {
        try {
            // The XDG config folder does not exist on a fresh system; an empty one is harmless and
            // gives the file manager something to show.
            mkdirSync(dir, { recursive: true, mode: 0o700 });
            const root = this.get_root();
            new Gtk.FileLauncher({ file: Gio.File.new_for_path(dir) }).launch(
                root instanceof Gtk.Window ? root : null,
                null,
                () => {},
            );
        } catch (err) {
            console.error(`[welcome] ${fmt(_('Could not open {dir}'), { dir })}: ${String(err)}`);
        }
    }

    // ── Small helpers ─────────────────────────────────────────────────────────────────────────

    private formColumn(): Gtk.Box {
        return new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 18,
            marginTop: 12,
            marginBottom: 12,
            marginStart: 16,
            marginEnd: 16,
        });
    }

    private infoRow(icon: string, title: string, subtitle: string): Adw.ActionRow {
        const row = new Adw.ActionRow({ title: markup(title), subtitle: markup(subtitle) });
        row.add_prefix(new Gtk.Image({ iconName: icon }));
        return row;
    }

    private choiceRow(icon: string, title: string, subtitle: string, run: () => void): Adw.ActionRow {
        const row = this.infoRow(icon, title, subtitle);
        row.set_activatable(true);
        row.add_suffix(new Gtk.Image({ iconName: 'go-next-symbolic' }));
        row.connect('activated', run);
        return row;
    }
}
