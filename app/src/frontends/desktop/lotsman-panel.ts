/**
 * BhLotsmanPanel — the side panel that holds the assistant: lotsman's `EmbeddedChat` and a header.
 *
 * Which agent answers, where it comes from, the download of OpenCode, the login at a provider: all of that is
 * the widget's, the same as in Lotsman's own window. This file adds what belongs to this app: which tools an
 * agent has and in whose words they are asked about, the conversations dialog, and the end of the process.
 *
 * **Nothing happens until {@link openLotsmanPanel} is called, and it needs a plan.** Every decision (is the
 * assistant on, where may it write, which server does it get, what does the gate refuse) is in
 * `core/actions/assistant/lotsman-embed.ts` and testable without a display.
 *
 * What is policy here rather than chrome:
 *   - `limits` — every agent, the person's own one too, has this app's server and nothing else (ADR 0002,
 *     amendment of 2026-12-26). Under them the free models of OpenCode do not answer, so the widget asks for a
 *     provider before the first message.
 *   - `gate` sees every call by its real name; `hostTools` + `confirmTool` (ADR 0005, 0008) keep withheld tools
 *     out of the chat's own questions and of an always-allow.
 *   - An old conversation, begun before the limits, is shown and not continued.
 *
 * GJS-GUI → headless not verifiable (Sandbox Exit 144); build-verified. The wiring underneath is
 * covered by `tests/unit/assistant/lotsman-embed.test.ts`.
 */

import Adw from '@girs/adw-1';
import Gio from '@girs/gio-2.0';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { EmbeddedChat, initWidgetI18n, type PermissionQuestion } from '@lotsman/widget';

import {
    assistantGateAnswer,
    ensureLotsmanDataRoot,
    lotsmanEmbedPlan,
    type LotsmanEmbedPlan,
} from '../../core/actions/assistant/lotsman-embed.ts';
import { assistantToolWords, wordsForWrite } from '../../core/actions/assistant/tool-words.ts';
import { registerCatalogToolTiersForAllGroups } from '../mcp/catalog-registry.ts';
import { errorText } from './error-text.ts';
import { _, catalogueDir, fmt } from './i18n.ts';
import { currentMcpInstallation } from './self-launch.ts';
import { showToast } from './toast.ts';
import { BhAssistentDatenschutzDialog } from './views/assistent-datenschutz-dialog.ts';
import { BhGespraecheDialog } from './views/gespraeche-dialog.ts';
import Template from './lotsman-panel.blp?template';

// The chat speaks the domain `lotsman`; its catalogue lies beside ours.
initWidgetI18n(catalogueDir());

/** The pane, if the person said yes to the assistant and did not choose the old engine; otherwise null. */
export function openLotsmanPanel(): BhLotsmanPanel | null {
    // The chat asks by tier, and the tiers come from the catalog's own flags.
    registerCatalogToolTiersForAllGroups();
    const plan = lotsmanEmbedPlan({ installation: currentMcpInstallation() });
    if (!plan) return null;
    const panel = new BhLotsmanPanel();
    try {
        panel.build(plan);
    } catch (err) {
        // A pane that cannot be built must not take the window with it: the app's actual job is the tax return.
        console.error(`[app] assistant: ${err}`);
        panel.showProblem(err);
    }
    return panel;
}

export class BhLotsmanPanel extends Gtk.Box {
    /** Called by the window to hide the panel (the header toggle owns the state). */
    onClose: (() => void) | null = null;

    private embedded: EmbeddedChat | null = null;
    /** The stored conversation on screen, if one was opened from the list. */
    private openedId: string | null = null;

    declare private _chat_bin: Gtk.Box;
    declare private _old_chat_banner: Adw.Banner;

    static {
        GObject.registerClass(
            { GTypeName: 'BhLotsmanPanel', Template, InternalChildren: ['chat_bin', 'old_chat_banner'] },
            this,
        );
    }

    constructor() {
        super();
        const actions = new Gio.SimpleActionGroup();
        const add = (name: string, run: () => void) => {
            const action = new Gio.SimpleAction({ name });
            action.connect('activate', run);
            actions.add_action(action);
        };
        add('new-chat', () => this.newChat());
        add('conversations', () => this.showConversations());
        add('providers', () => this.showProviders());
        add('privacy', () => new BhAssistentDatenschutzDialog().present(this));
        this.insert_action_group('assistant', actions);
    }

    /** Template handler for the close button. The window owns the visibility. */
    private _onCloseClicked(): void {
        this.onClose?.();
    }

    /** Template handler for the button of the banner over an old conversation. */
    private _onNewChatClicked(): void {
        this.newChat();
    }

    /** Build the chat for a plan, which is the only thing that may produce one. */
    build(plan: LotsmanEmbedPlan): void {
        ensureLotsmanDataRoot(plan.dataRoot);
        const embedded = new EmbeddedChat({
            dir: plan.dataRoot,
            mcpServers: plan.mcpServers,
            limits: plan.limits,
            gate: (question) => assistantGateAnswer(question.view),
            hostTools: plan.hostTools,
            confirmTool: (question) => this.confirmTool(question),
            toolPresenter: (call) => assistantToolWords(call),
            onNotice: (message) => console.error(`[lotsman] ${message}`),
        });
        embedded.set_vexpand(true);
        this._chat_bin.append(embedded);
        this.embedded = embedded;
    }

    /** The chat could not be built: say so in its place. The rest of the app goes on. */
    showProblem(error: unknown): void {
        const page = new Adw.StatusPage({
            icon_name: 'dialog-warning-symbolic',
            title: _('The Assistant Did Not Start'),
            description: fmt(_('The rest of the app works as usual. The reason: {error}'), {
                error: errorText(error),
            }).replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;')),
            vexpand: true,
        });
        page.add_css_class('compact');
        this._chat_bin.append(page);
    }

    private newChat(): void {
        this.openedId = null;
        this._old_chat_banner.set_revealed(false);
        this.embedded?.chat?.newChat();
    }

    /** The list of stored conversations. It works before there is an agent: then they can only be deleted. */
    showConversations(): void {
        const embedded = this.embedded;
        if (!embedded) return;
        new BhGespraecheDialog(embedded.sessions, {
            canOpen: () => embedded.chat !== null,
            open: (id) => {
                const record = embedded.sessions.get(id);
                if (!record || !embedded.chat) return;
                this.openedId = id;
                embedded.chat.open(record);
                this._old_chat_banner.set_revealed(record.hostOnly !== true);
            },
            // The one on screen goes first: an answer that still arrives would be written into a deleted
            // conversation. A chat that was not opened from the list may be any of them.
            beforeRemove: (id) => {
                if (this.openedId === null || this.openedId === id) this.newChat();
            },
        });
    }

    /** The providers the person connected, and the way to connect one. */
    showProviders(): void {
        const embedded = this.embedded;
        if (!embedded) return;
        void embedded.ready.then(() => {
            const chat = embedded.chat;
            if (!chat) return showToast(_('Set up the assistant first.'));
            if (chat.hasLogin) return chat.openProviderSettings();
            showToast(_('Your agent uses its own login, so there is nothing to connect here.'));
        });
    }

    /**
     * The app's own confirmation for a withheld tool (ADR 0005, 0008): one call, never an always. Only
     * "Allow once" answers true; Cancel, Escape and a closed window all decline. The heading is the app's
     * sentence for the tool, the text what lotsman read from the call itself.
     */
    private confirmTool(question: PermissionQuestion): Promise<boolean> {
        const { tool, locations, rawInput, hostTool } = question.view;
        const lines = [_('The assistant wants to run this action. It cannot be undone from here.'), ...locations];
        if (rawInput) lines.push(rawInput.length > 1000 ? `${rawInput.slice(0, 1000)}…` : rawInput);
        const heading = (hostTool ? wordsForWrite(hostTool.tool) : null) ?? tool;
        const dlg = new Adw.AlertDialog({ heading, body: lines.join('\n\n') });
        dlg.add_response('cancel', _('Cancel'));
        dlg.add_response('allow-once', _('Allow once'));
        dlg.set_response_appearance('allow-once', Adw.ResponseAppearance.DESTRUCTIVE);
        dlg.set_close_response('cancel');
        dlg.set_default_response('cancel');
        return new Promise<boolean>((resolve) => {
            dlg.choose(this, null, (_s, res) => {
                try {
                    resolve(dlg.choose_finish(res) === 'allow-once');
                } catch {
                    resolve(false);
                }
            });
        });
    }

    /**
     * Stop the agent, a download and a look that still runs. The window waits for this before it closes: a
     * process left behind would still hold a server onto this person's bookkeeping. Safe to call when nothing
     * was ever built.
     */
    async shutdown(): Promise<void> {
        const embedded = this.embedded;
        this.embedded = null;
        await embedded?.shutdown();
    }
}
