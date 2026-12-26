/**
 * The main application window.
 *
 * Layout (native Adwaita, built programmatically — Blueprint can come later):
 *
 *   Adw.NavigationSplitView
 *   ├─ sidebar:  Adw.ToolbarView [ HeaderBar(title + menu) | Entity-Card + Jahr-Segmente | nav rows ]
 *   └─ content:  Adw.ToolbarView [ HeaderBar(view title) | Banner + Stack ]
 *
 * The sidebar mirrors the web review UI's nav (see nav.ts); identity lives IN the sidebar per the
 * v3 design (BhEntitySwitcher card + BhYearSwitcher segments, widgets/), fed from the real backend
 * (see entities.ts). Views come from the registry; unported ids fall back to a placeholder.
 */

import Adw from '@girs/adw-1';
import Gtk from '@girs/gtk-4.0';
import Gio from '@girs/gio-2.0';
import GLib from '@girs/glib-2.0';
import GObject from '@girs/gobject-2.0';

import { APP_NAME } from './constants.ts';
import { registerAppIcons } from './icons.ts';
import { registerToastOverlay } from './toast.ts';
import { SyncController } from './sync-controller.ts';
import { installShortcuts } from './shortcuts.ts';
import { NAV_ITEMS, isTabHost, visibleNavItems, type NavItem, type NavViewId } from './nav.ts';
import { BhHomeView } from './views/home-view.ts';
import { reads } from './read/index.ts';
import type { HomeCounts } from '../../core/elster/home.ts';
import { isFirstRun } from '../../core/actions/entities.ts';
import type { AbrufErgebnis } from '../../core/actions/mail-eingang.ts';
import { runAction } from '../../core/commands/catalog/run.ts';
import { isAssistantEnabled, loadMailEingang, loadManifest } from '../../core/config/index.ts';
import { capabilities } from '../../core/countries/index.ts';
import { loadAppWorkspace, type AppEntity, type AppWorkspace } from './entities.ts';
import { showToast } from './toast.ts';
import { ensurePrivacyAck } from './views/datenschutz-dialog.ts';
import { showSupportPrompt } from './views/support-dialog.ts';
import { presentRemoveEntity, presentRenameEntity } from './views/entity-dialogs.ts';
import { BhSetupAssistant } from './views/setup-assistant.ts';
import { AssistantApprovals } from './views/assistant-approvals.ts';
import { openEnterCodeDialog, openJoinDialog } from './views/pairing-dialogs.ts';
import { BhWelcome, type WelcomeChoice } from './views/welcome.ts';
import { isDemoMode } from '../../core/config/demo.ts';
import { loadUserSettings, shouldShowWelcome } from '../../core/config/user-settings.ts';
import {
    setupGapFingerprint,
    setupGaps,
    shouldShowSetupBanner,
    type SetupGap,
    type SetupGapEntity,
} from '../../core/actions/setup-gaps.ts';
import { canRestart, rememberMode, restartInMode } from './restart.ts';
import { appSession } from './data/session.ts';
import { clearYearCache } from './data/assistent.ts';
import { manifestRevision, reloadEst } from './data/settings.ts';
import { deviceBanner } from './device-text.ts';
import { startDeviceService, type DeviceService } from './device-service.ts';
import { DeviceWatch } from './device-watch.ts';
import { VIEW_FACTORIES } from './views/registry.ts';
import { bumpViewEpoch, markup } from './views/util.ts';
import { renderHeaderActions, renderHeaderToggle } from './widgets/header-actions.ts';
import { BhEntitySwitcher } from './widgets/entity-switcher.ts';
import { BhYearSwitcher } from './widgets/year-switcher.ts';
import { presentContextDialog } from './widgets/context-dialog.ts';
import { badgeLabel, contextTitle, demoBannerVariant, navBadgeCounts } from './widgets/phone-rules.ts';
import { lastSectionStore, resolveLastSection } from './last-section.ts';
import { BhAssistentPanel } from './assistent-panel.ts';
import { BhLotsmanPanel } from './lotsman-panel.ts';
import { lotsmanEmbedPlan } from '../../core/actions/assistant/lotsman-embed.ts';
import { syncStatus } from '../../core/vault/manage.ts';
import { mayChangeBooks } from '../../core/vault/state.ts';
import { registerCatalogToolTiersForAllGroups } from '../mcp/catalog-registry.ts';
import { currentMcpInstallation } from './self-launch.ts';

import Template from './window.blp?template';
import type { PortedView } from './view.ts';
import { _, fmt } from './i18n.ts';
import { errorText } from './error-text.ts';
import { logTiming, timingOn } from '@steuererklaerung/shared';

// window.blp names these three as `$BhEntitySwitcher`, `$BhYearSwitcher` and `$BhAssistentPanel`,
// which GtkBuilder resolves by GType at instantiation — so each class has to be REGISTERED before
// the template is built, and importing the module is what registers it.
//
// Without these calls the imports are only ever used as types, and a linter will helpfully suggest
// `import type` — after which the modules are never loaded, no `registerClass` runs, and the window
// dies on an unresolvable class name rather than on anything a reader would connect to the change.
GObject.type_ensure(BhEntitySwitcher.$gtype);
GObject.type_ensure(BhYearSwitcher.$gtype);
GObject.type_ensure(BhAssistentPanel.$gtype);

/** `STEUER_APP_SIZE="1280 1440"` → the window's initial size; the shipped default otherwise. */
function startupSize(): { defaultWidth: number; defaultHeight: number } {
    const raw = process.env.STEUER_APP_SIZE;
    const [w, h] = (raw ?? '').split(/\s+/).map((n) => Number.parseInt(n, 10));
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
        return { defaultWidth: w, defaultHeight: h };
    }
    if (raw) console.error(`[app] STEUER_APP_SIZE="${raw}" ist keine Größe — erwartet "<Breite> <Höhe>".`);
    return { defaultWidth: 1100, defaultHeight: 760 };
}

export class MainWindow extends Adw.ApplicationWindow {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhMainWindow',
                Template,
                Properties: {
                    // Read-only: the window owns the answer, a view only ever asks. See `narrow`
                    // below and `widgets/narrow.ts` for the subscription side.
                    narrow: GObject.ParamSpec.boolean(
                        'narrow',
                        'Narrow',
                        'Whether the window is phone-sized (the max-width: 480px breakpoint)',
                        GObject.ParamFlags.READABLE,
                        false,
                    ),
                },
                InternalChildren: [
                    'split_view',
                    'phone_breakpoint',
                    'sidebar_page',
                    'sidebar_title',
                    'entity_switcher',
                    'year_switcher',
                    'nav_list',
                    'content_page',
                    'content_title',
                    'title_stack',
                    'context_button',
                    'context_label',
                    'assistant_split',
                    'toast_overlay',
                    'sync_button',
                    'view_action',
                    'view_menu',
                    'view_toggle',
                    'assistant_toggle',
                    'assistant_stack',
                    'assistant_panel',
                    'banner',
                    'setup_bar',
                    'setup_label',
                    'setup_close',
                    'setup_finish',
                    'stack',
                ],
            },
            this,
        );
    }

    private workspace: AppWorkspace | null = null;
    private loadError: string | null = null;
    private currentEntity: AppEntity | null = null;
    private sync: SyncController | null = null;
    private currentYear = 0;
    /** The assistant's pane, once {@link buildLotsmanPane} built one. `null` = no pane, no process. */
    private lotsman: BhLotsmanPanel | null = null;
    private approvals: AssistantApprovals | null = null;
    private deviceService: DeviceService | null = null;
    private readonly deviceWatch = new DeviceWatch({
        booksChanged: () => this.reloadChangedBooks(),
        devicesChanged: () => {
            this.deviceService?.check();
            this.ported.get('settings')?.devicesChanged?.();
            this.refreshBanner();
        },
    });
    /** The manifest the pages were built from. */
    private manifestSeen: string | null = null;
    private bannerAction: () => void = () => undefined;

    // Every widget below comes from window.blp — the whole tree is declared there, including all
    // three breakpoints (which needed four lines of boxed GObject.Value each in TypeScript) and the
    // Assistent toggle's two-way binding.
    declare private _split_view: Adw.NavigationSplitView;
    declare private _phone_breakpoint: Adw.Breakpoint;
    declare private _sidebar_page: Adw.NavigationPage;
    declare private _sidebar_title: Adw.WindowTitle;
    declare private _entity_switcher: BhEntitySwitcher;
    declare private _year_switcher: BhYearSwitcher;
    declare private _nav_list: Gtk.ListBox;
    declare private _content_page: Adw.NavigationPage;
    declare private _content_title: Adw.WindowTitle;
    declare private _title_stack: Gtk.Stack;
    declare private _context_button: Gtk.MenuButton;
    declare private _context_label: Gtk.Label;
    declare private _assistant_split: Adw.OverlaySplitView;
    declare private _toast_overlay: Adw.ToastOverlay;
    declare private _sync_button: Gtk.Button;
    declare private _view_action: Gtk.Button;
    declare private _view_menu: Gtk.MenuButton;
    declare private _view_toggle: Gtk.ToggleButton;
    declare private _assistant_toggle: Gtk.ToggleButton;
    declare private _assistant_stack: Gtk.Stack;
    declare private _assistant_panel: BhAssistentPanel;
    declare private _banner: Adw.Banner;
    declare private _setup_bar: Gtk.ActionBar;
    declare private _setup_label: Gtk.Label;
    declare private _setup_close: Gtk.Button;
    declare private _setup_finish: Gtk.Button;
    declare private _stack: Gtk.Stack;

    // Ported native views by view id (rebuilt per entity); placeholders aren't tracked here.
    private readonly ported = new Map<string, PortedView>();

    /** The badge label of each sidebar row by view id; rebuilt with the rows. */
    private readonly navBadges = new Map<string, Gtk.Label>();

    /** Backs the `narrow` property; `notify` is emitted by hand, see {@link watchBreakpoint}. */
    private narrowState = false;

    /** Stores the last open section per entity. */
    private readonly lastSection = lastSectionStore();

    /** Whether row selection should write to {@link lastSection}; disabled during programmatic restore. */
    private saveLastSectionOnSelect = true;

    /**
     * Whether the window is phone-sized — the `max-width: 480px` rung of the ladder in window.blp.
     *
     * The ONE place that answers "are we on a phone?". A view that measures the window itself
     * measures the wrong thing sooner or later: an in-view `Adw.BreakpointBin` sees the content
     * pane (537 px inside a 1280 px window), and a hand-rolled width check sees whatever GTK
     * happens to have allocated at that moment. Subscribe with `onNarrow()` from
     * `widgets/narrow.ts` rather than reading this once at build time — a view is built before it
     * is rooted, and the window resizes afterwards.
     */
    get narrow(): boolean {
        return this.narrowState;
    }

    constructor(application: Adw.Application) {
        super({
            application,
            title: APP_NAME,
            // STEUER_APP_SIZE="W H" (dev/testing hook): the window size, applied BEFORE the window
            // maps. Resizing afterwards is not reliable — `set_default_size` on a mapped window is
            // a request the compositor may ignore, and `default-width` then reads back the value
            // that was ASKED FOR while the window renders at its old size. A screenshot rig that
            // trusted that property produced 1100×760 pictures and reported success.
            // width-request / height-request live in window.blp.
            ...startupSize(),
        });
        // Before anything resolves an icon by name: put the shipped icon theme on the search path.
        registerAppIcons(this);
        if (timingOn()) this.watchMainLoopStalls();
        if (process.env.STEUER_DEBUG_MEASURE) {
            // Late on purpose, and later than it looks like it needs to be: every list in this app
            // fills from an async load, so a sweep at 1.5 s measures the empty placeholders and
            // reports a view "clean" that renders clipped a second later. Keep this at or above
            // screenshot.sh's STEUER_SHOT_SETTLE.
            const delay = Number.parseInt(process.env.STEUER_DEBUG_MEASURE_DELAY ?? '', 10) || 4000;
            this.connect('map', () => {
                GLib.timeout_add(GLib.PRIORITY_LOW, delay, () => {
                    this.debugMeasure();
                    return GLib.SOURCE_REMOVE;
                });
            });
        }
        this.watchBreakpoint();
        this.buildUi();
        this.installNavAction();
        this.installSetupAction();
        this.installWorkspaceChangedAction();
        this.installWelcomeActions();
        this.installShortcutActions();
        this.loadData();
        // A new person gets the welcome; it ends in the setup assistant when they choose their own
        // data. Someone who already finished it — or skipped it with a manifest already on disk —
        // still gets the assistant when there is no manifest: the pseudo-entity below fails every
        // save with "Kein Manifest … zum Speichern vorhanden", and its only remedy is a terminal.
        // Someone who put the welcome off gets the setup banner instead of an assistant on every launch.
        if (!isDemoMode() && shouldShowWelcome()) this.presentWelcome();
        // A copy that is still empty waits for the main device; there is nothing to set up on it.
        else if (isFirstRun() && !loadUserSettings().welcomeDeferred && mayChangeBooks()) this.presentSetup();
        // Dev/testing hook: STEUER_APP_SETUP_PAGE also opens the new-entity assistant on a workspace.
        else if (process.env.STEUER_APP_SETUP_PAGE) this.presentSetup();
    }

    /** `win.welcome` (menu) and `win.use-own-data` (demo banner). */
    private installWelcomeActions(): void {
        const welcome = new Gio.SimpleAction({ name: 'welcome' });
        welcome.connect('activate', () => this.presentWelcome());
        this.add_action(welcome);

        const own = new Gio.SimpleAction({ name: 'use-own-data' });
        own.connect('activate', () => this.confirmSwitchMode('own'));
        this.add_action(own);

        const switchMode = new Gio.SimpleAction({ name: 'switch-mode', parameterType: GLib.VariantType.new('s') });
        switchMode.connect('activate', (_action, param) => {
            this.confirmSwitchMode(param?.get_string()[0] === 'demo' ? 'demo' : 'own');
        });
        this.add_action(switchMode);

        // A view changed what the setup banner reads (an account was assigned): re-ask it.
        const setupChanged = new Gio.SimpleAction({ name: 'setup-changed' });
        setupChanged.connect('activate', () => this.refreshSetupBanner());
        this.add_action(setupChanged);

        const assistant = new Gio.SimpleAction({ name: 'assistant-preference' });
        assistant.connect('activate', () => this.applyAssistantPreference());
        this.add_action(assistant);

        // Rows of the settings lead to the assistant's own dialogs. Without the person's yes there is no pane.
        for (const [name, show] of [
            ['assistant-providers', (panel: BhLotsmanPanel) => panel.showProviders()],
            ['assistant-conversations', (panel: BhLotsmanPanel) => panel.showConversations()],
        ] as const) {
            const action = new Gio.SimpleAction({ name });
            action.connect('activate', () => {
                if (!isAssistantEnabled()) return;
                this._assistant_split.set_show_sidebar(true);
                if (this.lotsman) show(this.lotsman);
            });
            this.add_action(action);
        }
    }

    private presentWelcome(): void {
        new BhWelcome(
            (choice) => this.onWelcomeFinished(choice),
            () => this.refreshBanner(),
            this,
        ).present(this);
    }

    private onWelcomeFinished(choice: WelcomeChoice): void {
        this.applyAssistantPreference();
        const wantsDemo = choice === 'demo';
        // Already in the mode that was picked: nothing to restart. Own data without a manifest
        // goes on to the setup assistant, the one place a configuration is written.
        if (choice !== 'existing' && wantsDemo === isDemoMode()) {
            if (choice === 'device') {
                this.showDevices();
                openEnterCodeDialog(this, (device) => openJoinDialog(this, device, () => this.refreshBanner()));
                return;
            }
            if (!wantsDemo && isFirstRun()) this.presentSetup();
            return;
        }
        this.restartInto(wantsDemo ? 'demo' : 'own');
    }

    /**
     * Ask before switching between demo and own data. The switch restarts the app — a running
     * process re-pointed at another workspace is how the two would get mixed.
     */
    private confirmSwitchMode(mode: 'demo' | 'own'): void {
        const dialog = new Adw.AlertDialog({
            heading: mode === 'demo' ? _('Switch to the demo?') : _('Switch to your own data?'),
            body:
                mode === 'demo'
                    ? _('The app restarts with fictional sample data. Your own data is not changed.')
                    : _('The app restarts with your own data. The demo data stays separate.'),
        });
        dialog.add_response('cancel', _('Cancel'));
        dialog.add_response('restart', _('Restart'));
        dialog.set_response_appearance('restart', Adw.ResponseAppearance.SUGGESTED);
        dialog.set_default_response('restart');
        dialog.set_close_response('cancel');
        dialog.connect('response', (_dialog, response) => {
            if (response === 'restart') this.restartInto(mode);
        });
        dialog.present(this);
    }

    private restartInto(mode: 'demo' | 'own'): void {
        const app = this.get_application();
        if (!app || !canRestart()) {
            rememberMode(mode);
            showToast(_('Please restart the app yourself to switch.'));
            return;
        }
        restartInMode(app, mode);
    }

    /**
     * The assistant switched on or off ({@link isAssistantEnabled}), at the start and whenever the person changes
     * it. Off hides the toggle and ends the agent at once; a build that does not offer the assistant is always
     * off, so the star never appears there.
     */
    private applyAssistantPreference(): void {
        const enabled = isAssistantEnabled();
        this._assistant_toggle.set_visible(enabled);
        if (enabled) {
            if (!this.approvals) {
                // The assistant's requests for approval (ADR 0008): the MCP child signals, this reacts.
                this.approvals = new AssistantApprovals(this);
                this.approvals.start();
            }
            if (this._assistant_split.get_show_sidebar()) this.buildLotsmanPane();
            return;
        }
        this._assistant_split.set_show_sidebar(false);
        this.approvals?.stop();
        this.approvals = null;
        const panel = this.lotsman;
        this.lotsman = null;
        if (!panel) return;
        this._assistant_stack.remove(panel);
        panel.shutdown().catch((err: unknown) => console.error(`[app] assistant: ${err}`));
    }

    /**
     * Build the assistant's pane when it is first shown, and only if {@link lotsmanEmbedPlan} hands over a plan:
     * the person said yes, and did not choose the old engine.
     *
     * Building it looks for agents on this computer and may start one to ask what it offers, so it does not
     * happen at the start of the app for somebody who only wants to enter a receipt. The pane is added to the
     * stack HERE rather than declared in window.blp, because a declared one exists whether or not it may.
     */
    private buildLotsmanPane(): void {
        if (this.lotsman) return;
        // The chat asks by tier, and the tiers come from the catalog's own flags.
        registerCatalogToolTiersForAllGroups();
        const plan = lotsmanEmbedPlan({ installation: currentMcpInstallation() });
        if (!plan) return;
        const panel = new BhLotsmanPanel();
        panel.onClose = () => this._assistant_split.set_show_sidebar(false);
        try {
            panel.build(plan);
        } catch (err) {
            // A pane that cannot be built must not take the window with it: the app's actual job is the tax return.
            console.error(`[app] assistant: ${err}`);
            panel.showProblem(err);
        }
        this._assistant_stack.add_named(panel, 'lotsman');
        this._assistant_stack.set_visible_child_name('lotsman');
        this.lotsman = panel;
    }

    /**
     * Registry actions from the entity switcher. Rename and remove act on the CURRENT entity; on
     * success the whole workspace is re-read, because the entity list, the year list and every
     * view's data source change together.
     */
    private onEntityManage(action: 'create' | 'rename' | 'remove', id: string): void {
        if (action === 'create') {
            this.presentSetup();
            return;
        }
        const entity = this.workspace?.entities.find((e) => e.id === id);
        if (!entity) return;
        const done = (message: string, changed: boolean) => {
            showToast(message);
            if (!changed) return;
            this.loadData();
            this.renderNav();
            this.restoreInitialView();
        };
        if (action === 'rename') presentRenameEntity(this, entity, done);
        else presentRemoveEntity(this, entity, done);
    }

    /** `win.setup` — reachable from the menu too, for adding a further entity later. */
    private installSetupAction(): void {
        const action = new Gio.SimpleAction({ name: 'setup' });
        action.connect('activate', () => this.presentSetup());
        this.add_action(action);
    }

    /**
     * `win.workspace-changed` — a view rewrote something the nav is built from (the tax switch, ADR
     * 0001). Unlike loadData() this keeps the active entity, year and view, so the person stays on
     * the page where they flipped the switch. Deferred to idle: renderNav destroys the very view
     * whose handler fired the action.
     */
    private installWorkspaceChangedAction(): void {
        const action = new Gio.SimpleAction({ name: 'workspace-changed' });
        action.connect('activate', () => {
            GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                this.reloadWorkspaceInPlace();
                return GLib.SOURCE_REMOVE;
            });
        });
        this.add_action(action);
    }

    private reloadWorkspaceInPlace(): void {
        const entityId = this.currentEntity?.id;
        const view = this._stack.get_visible_child_name();
        try {
            this.manifestSeen = manifestRevision();
            this.workspace = loadAppWorkspace();
            this.loadError = null;
        } catch (err) {
            this.loadError = errorText(err);
            this.refreshBanner();
            return;
        }
        appSession().invalidate(entityId);
        const entity = this.workspace.entities.find((e) => e.id === entityId);
        if (!entity) {
            this.loadData();
            return;
        }
        this.currentEntity = entity;
        if (!entity.years.includes(this.currentYear)) this.currentYear = entity.defaultYear;
        this.renderEntitySwitcher();
        this.renderYearSwitcher();
        this.renderNav();
        if (view) this.selectNavByView(view, { saveLastSection: false });
        else this.restoreInitialView();
        this.refreshBanner();
        this.syncAssistantContext();
    }

    /**
     * Another device changed the books, or a new state replaced this copy. The pages are built anew
     * only when the configuration changed too: that would drop what is typed on the visible one.
     */
    private reloadChangedBooks(): void {
        const manifest = manifestRevision();
        // A new device whose copy has not arrived yet: there is nothing to show.
        if (manifest === null) return;
        appSession().invalidate();
        clearYearCache();
        if (manifest !== this.manifestSeen) this.reloadWorkspaceInPlace();
        else if (this._stack.get_visible_child_name() !== 'settings') this.reloadVisibleView();
    }

    /**
     * Show the first-run assistant. On success the whole workspace is re-read and the nav rebuilt,
     * because the entity list, the year list and every view's data source all changed at once.
     */
    private presentSetup(): void {
        const assistant = new BhSetupAssistant(() => {
            this.loadData();
            this.renderNav();
            this.restoreInitialView();
        }, this);
        assistant.present(this);
    }

    /**
     * `win.navigate("<view>")` — lets any nested view jump to a top-level nav entry (e.g. a
     * Steuererklärung step's "Buchungen öffnen" deep-link → the Buchungen view). The action bubbles
     * up the widget tree via Gtk.Widget.activate_action, so views don't need a callback threaded
     * through the tab hubs. No-op when the target view isn't visible for the active entity.
     */
    /**
     * Keyboard access: Ctrl+1…9 for the sidebar, F5, Ctrl+F, Ctrl+, and Ctrl+?.
     *
     * `navigate` goes through `selectNavByView` rather than the stack directly, so the sidebar
     * selection follows the keyboard — a content stack switched behind a sidebar still pointing at
     * the previous row is the kind of split state that makes the next click do the wrong thing.
     */
    private installShortcutActions(): void {
        installShortcuts(this, {
            navigate: (view) => this.selectNavByView(view),
            reloadVisible: () => this.reloadVisibleView(),
            visibleView: () => this._stack.get_visible_child(),
        });
    }

    private installNavAction(): void {
        const navigate = new Gio.SimpleAction({ name: 'navigate', parameterType: GLib.VariantType.new('s') });
        navigate.connect('activate', (_action, param) => {
            const [view, tab] = (param?.get_string()[0] ?? '').split('/');
            if (!view) return;
            this.selectNavByView(view);
            const target = this.ported.get(view);
            if (tab && isTabHost(target)) target.showTab(tab);
        });
        this.add_action(navigate);
    }

    /**
     * Select the sidebar row whose view id matches (fires row-selected → switches + reloads).
     *
     * Programmatic callers such as startup restore can pass `{ saveLastSection: false }` so the
     * store is only updated by an actual user gesture, not by a dev/testing override or by
     * reselecting the previously stored view.
     */
    private selectNavByView(view: string, options: { saveLastSection?: boolean } = {}): void {
        const save = options.saveLastSection ?? true;
        const previous = this.saveLastSectionOnSelect;
        this.saveLastSectionOnSelect = save;
        try {
            for (let row = this._nav_list.get_first_child(); row; row = row.get_next_sibling()) {
                if (row instanceof Gtk.ListBoxRow && row.get_name() === view) {
                    this._nav_list.select_row(row);
                    return;
                }
            }
            // NOT silent. Returning quietly is what made a mistyped id ('transaktionen' for
            // 'transactions') look like a button that simply did nothing: no error, no console line, no
            // failing test. A miss is either a typo — now a red build, via NavViewId — or a view hidden
            // for this entity, which is a legitimate no-op worth seeing while developing.
            console.error(
                `[app] win.navigate("${view}") traf keine Nav-Zeile. Bekannt: ${this.navRowNames().join(', ')}`,
            );
        } finally {
            this.saveLastSectionOnSelect = previous;
        }
    }

    /** The nav ids currently in the sidebar — for the diagnostic above. */
    private navRowNames(): string[] {
        const names: string[] = [];
        for (let row = this._nav_list.get_first_child(); row; row = row.get_next_sibling()) {
            if (row instanceof Gtk.ListBoxRow) names.push(row.get_name() ?? '');
        }
        return names;
    }

    /**
     * Keep {@link narrow} in step with the breakpoint the window is actually on.
     *
     * Identity against the named rung from window.blp, not a width comparison: the condition lives
     * in one place that way, and a change to the 480px number cannot leave a stale copy behind in
     * TypeScript. `current-breakpoint` is a single breakpoint (see the ladder comment in the
     * template), so `=== phone` is exactly "the phone rung is the one in force".
     */
    private watchBreakpoint(): void {
        const sync = () => {
            const next = this.get_current_breakpoint() === this._phone_breakpoint;
            if (next === this.narrowState) return;
            this.narrowState = next;
            this.notify('narrow');
            this.refreshHeaderActions();
            this.renderContextButton();
            this.refreshBanner();
        };
        this.connect('notify::current-breakpoint', sync);
        sync();
    }

    /**
     * Re-ask the visible view what it offers from the header bar, and render that.
     *
     * Asked rather than cached because the answer moves under us: Invoices only knows whether the
     * back-end can create a draft once it has loaded the entity's capabilities, and a tab hub's
     * actions are whichever tab is showing. Views call this through `headerActionsChanged` in
     * `widgets/header-actions.ts`; the window calls it on every view switch and breakpoint change.
     */
    refreshHeaderActions(): void {
        const view = this._stack.get_visible_child_name();
        const ported = view ? this.ported.get(view) : undefined;
        renderHeaderActions(
            { button: this._view_action, menu: this._view_menu },
            ported?.headerActions?.() ?? [],
            this.narrowState,
        );
        renderHeaderToggle(this._view_toggle, ported?.headerToggle?.());
    }

    /**
     * Wire the tree that window.blp declares.
     *
     * What is NOT here any more is the point: the split view, both header bars, the primary menu,
     * the identity block, the scroller, both navigation pages, the toast overlay and the assistant
     * split are all declared in the template. So are the three breakpoints — each of which needed a
     * boxed `GObject.Value` here, because `add_setter` takes one and the looser @girs typings
     * happened to accept a raw boolean — and the Assistent toggle's bidirectional binding.
     *
     * The titles stay in TypeScript because they come from {@link APP_NAME}, which is a constant
     * rather than a caption: putting the literal in the template would fork the application name.
     */
    private buildUi(): void {
        this._sidebar_page.set_title(APP_NAME);
        this._content_page.set_title(APP_NAME);
        this._sidebar_title.set_title(APP_NAME);
        this._content_title.set_title(APP_NAME);

        this._nav_list.connect('row-selected', (_list, row) => {
            if (row) this.onNavRowSelected(row);
        });
        // The row that is selected already gives no `row-selected`, yet a tap on it on a phone means "open it".
        this._nav_list.connect('row-activated', () => {
            if (this._split_view.get_collapsed()) this._split_view.set_show_content(true);
        });

        this._entity_switcher.onChanged = (id) => this.onEntityChanged(id);
        this._entity_switcher.onManage = (action, id) => this.onEntityManage(action, id);
        this._year_switcher.onChanged = (year) => this.onYearChanged(year);
        // The button only opens a sheet: no popover to show, so the "popup" IS the dialog. The
        // toggle is released straight away, or the button would stay pressed behind the sheet.
        this._context_button.set_create_popup_func(() => {
            this._context_button.set_active(false);
            this.presentContext();
        });

        // Views and dialogs reach the overlay through this registration rather than through the
        // window, so a toast works from code that never sees the window.
        registerToastOverlay(this._toast_overlay);
        this.connect('close-request', () => {
            this.sync?.dispose();
            this.approvals?.stop();
            this.deviceWatch.stop();
            const service = this.deviceService;
            this.deviceService = null;
            if (!this.lotsman && !service) return false;
            // lotsman's agent is a SUBPROCESS, so the close waits for it: a window that just vanishes
            // leaves a child behind that still holds an MCP server onto this person's bookkeeping.
            // Clearing the field first makes the destroy-triggered second pass take the line above
            // rather than starting another shutdown.
            const panel = this.lotsman;
            this.lotsman = null;
            void Promise.allSettled([panel?.shutdown(), service?.stop()]).then(() => this.destroy());
            return true;
        });
        this.deviceService = startDeviceService();
        this.deviceWatch.start();
        this.sync = new SyncController(this._sync_button, {
            entity: () => this.currentEntity,
            entityById: (id) => this.workspace?.entities.find((e) => e.id === id) ?? null,
            view: () => this._stack.get_visible_child_name() ?? undefined,
            reloadView: () => this.reloadVisibleView(),
        });

        // The AI panel's own close button hides it; applying an intake proposal invalidates the
        // est snapshot, so the visible view is reloaded.
        this._assistant_panel.onClose = () => this._assistant_split.set_show_sidebar(false);
        this._assistant_panel.onApplied = () => this.refreshEstAfterApply();
        // Dev/testing hook: open the panel on launch (pairs with STEUER_APP_ASSIST_DEMO's seeded
        // chat). Not even for a screenshot in a build that does not offer the assistant.
        if (process.env.STEUER_APP_ASSIST_DEMO && isAssistantEnabled()) this._assistant_split.set_show_sidebar(true);
        // The wide-window breakpoint un-collapses the split view, and an un-collapsed one with
        // `pin-sidebar` off opens the sidebar by itself — a one-off `set_show_sidebar(false)` in
        // applyAssistantPreference() does not survive that. So the preference is enforced on every
        // change, not applied once.
        this._assistant_split.connect('notify::show-sidebar', () => {
            if (!this._assistant_split.get_show_sidebar()) return;
            if (isAssistantEnabled()) this.buildLotsmanPane();
            else this._assistant_split.set_show_sidebar(false);
        });
        this.applyAssistantPreference();
        this._banner.connect('button-clicked', () => this.bannerAction());
        this._setup_finish.connect('clicked', () => this.finishSetup());
        this._setup_close.connect('clicked', () => this.dismissSetupBanner());
    }

    /** Load entities/years from the backend, populate the switchers, then render the nav. */
    private loadData(): void {
        try {
            this.manifestSeen = manifestRevision();
            this.workspace = loadAppWorkspace();
            this.loadError = null;
        } catch (err) {
            this.loadError = errorText(err);
        }

        if (!this.workspace || this.workspace.entities.length === 0) {
            // Keep the app usable even if the store/manifest can't be read.
            this.workspace = {
                entities: [
                    {
                        id: 'default',
                        name: 'Steuererklärung',
                        kind: 'gbr',
                        country: 'DE',
                        taxModule: 'de',
                        capabilities: capabilities({}),
                        hasElster: false,
                        hasEst: false,
                        dmsType: 'builtin',
                        years: [],
                        defaultYear: new Date().getFullYear(),
                        accountKeys: [],
                    },
                ],
                defaultEntity: 'default',
                assistant: isAssistantEnabled(),
            };
        }

        // Default to the manifest's default entity, or the one named by STEUER_APP_ENTITY (dev/testing).
        const wanted = process.env.STEUER_APP_ENTITY;
        this.currentEntity =
            (wanted ? this.workspace.entities.find((e) => e.id === wanted) : undefined) ??
            this.workspace.entities.find((e) => e.id === this.workspace?.defaultEntity) ??
            this.workspace.entities[0];
        // STEUER_APP_YEAR (dev/testing hook) pins the initial year if that year has data for the entity.
        const wantedYear = Number(process.env.STEUER_APP_YEAR);
        this.currentYear =
            Number.isInteger(wantedYear) && this.currentEntity.years.includes(wantedYear)
                ? wantedYear
                : this.currentEntity.defaultYear;

        this.renderEntitySwitcher();
        this.renderYearSwitcher();
        this.renderNav();
        this.restoreInitialView();

        this.refreshBanner();
        this.syncAssistantContext();
        this.fetchMailOnStart();
        // STEUER_APP_SUPPORT_PROMPT=1 (dev/testing hook): show the post-filing support prompt right away,
        // so it can be screenshotted without a real ELSTER submission. Bypasses the once-per-year ledger.
        if (process.env.STEUER_APP_SUPPORT_PROMPT === '1') void showSupportPrompt(this);
        // STEUER_APP_PRIVACY_DIALOG=1 (dev/testing hook): the privacy notice before the first send.
        if (process.env.STEUER_APP_PRIVACY_DIALOG === '1') void ensurePrivacyAck(this);
    }

    /**
     * STEUER_DEBUG_TIMING: report stretches where the main loop did not run. A 20 ms timer that
     * fires 300 ms late means something synchronous (SQLite, a sync read, view construction) held
     * the UI for ~280 ms — the freeze a spinner page cannot even animate through.
     */
    private watchMainLoopStalls(): void {
        const TICK = 20;
        const THRESHOLD = 100;
        let last = GLib.get_monotonic_time();
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, TICK, () => {
            const t = GLib.get_monotonic_time();
            const late = (t - last) / 1000 - TICK;
            if (late > THRESHOLD) logTiming('mainloop stall', late);
            last = t;
            return GLib.SOURCE_CONTINUE;
        });
    }

    private mailFetchedOnStart = false;

    /**
     * Idee 15: fetch the mail folders that ask for it, once per app start, in the background. A failure
     * is only the one result line in the settings (the fetch records it); nothing interrupts the person.
     */
    private fetchMailOnStart(): void {
        if (this.mailFetchedOnStart || !this.workspace || !mayChangeBooks()) return;
        this.mailFetchedOnStart = true;
        const wanted = this.workspace.entities.filter((e) => {
            try {
                return loadMailEingang(e.id)?.onStart === true;
            } catch {
                return false;
            }
        });
        if (wanted.length === 0) return;
        void (async () => {
            for (const e of wanted) {
                try {
                    const r = (await runAction(
                        'mail_fetch',
                        { entityId: e.id },
                        { origin: 'desktop' },
                    )) as AbrufErgebnis;
                    if (r.ok && r.neu > 0) {
                        appSession().invalidate(e.id);
                        showToast(r.zusammenfassung);
                    }
                } catch {
                    /* recorded by the fetch itself */
                }
            }
            this.reloadVisibleView();
        })();
    }

    /**
     * Show the window banner for the highest-priority persistent condition: a data-load error
     * takes precedence; otherwise a "Demodaten" notice for the fictional demo entity; else hidden.
     */
    private refreshBanner(): void {
        this.refreshSetupBanner();
        // On a first run the missing manifest is not an error, it is the state the setup assistant
        // exists for — and it is already on screen saying so. A banner behind it that reads "Kein
        // Manifest gefunden" only tells the user something is broken while they are fixing it.
        if (this.loadError && !isFirstRun()) {
            // Banner title is Pango markup — escape the (raw exception) error text.
            this._banner.set_title(
                markup(fmt(_('Data could not be loaded completely: {error}'), { error: this.loadError })),
            );
            this._banner.set_button_label(null);
            this._banner.set_revealed(true);
            return;
        }
        const device = this.deviceBanner();
        if (device) {
            this._banner.set_title(markup(device));
            this._banner.set_button_label(_('Devices'));
            this.bannerAction = () => this.showDevices();
            this._banner.set_revealed(true);
            return;
        }
        if (this.currentEntity?.demo) {
            // One line on a phone: the full sentence plus a button wraps to two lines and 110 px.
            const short = demoBannerVariant(this.narrowState) === 'short';
            this._banner.set_title(
                markup(short ? _('Demo data') : _('Demo data – fictional examples, no real financial data')),
            );
            this._banner.set_button_label(short ? _('My data') : _('Use my own data'));
            this.bannerAction = () => this.confirmSwitchMode('own');
            this._banner.set_revealed(true);
            return;
        }
        this._banner.set_revealed(false);
    }

    private showDevices(): void {
        this.selectNavByView('settings');
        this.ported.get('settings')?.showDevices?.();
    }

    private deviceBanner(): string | null {
        try {
            return deviceBanner(syncStatus());
        } catch (err) {
            return errorText(err); // an unreadable role: nothing can be saved until it is repaired
        }
    }

    /** The manifest's entities for {@link setupGaps}; `null` when there is no manifest (or it is unreadable). */
    private setupGapEntities(): SetupGapEntity[] | null {
        if (isDemoMode() || isFirstRun()) return isDemoMode() ? [] : null;
        try {
            return loadManifest().entities;
        } catch {
            return null;
        }
    }

    /**
     * The setup banner: someone who put the welcome off and still misses an entity or an account.
     * Independent of the Adw.Banner above — a load error and a missing account can both be true.
     */
    private refreshSetupBanner(): void {
        const gaps = setupGaps(this.setupGapEntities());
        this.setupGapsShown = gaps;
        const show = !isDemoMode() && shouldShowSetupBanner(loadUserSettings(), gaps);
        if (show) {
            const first = gaps[0];
            this._setup_label.set_label(
                first.kind === 'no-entity'
                    ? _('Setup is not finished: no business or private tax return is set up yet.')
                    : fmt(_('Setup is not finished: “{entity}” has no bank account yet.'), {
                          entity: first.entityName,
                      }),
            );
        }
        this._setup_bar.set_revealed(show);
    }

    private setupGapsShown: SetupGap[] = [];

    /** „Finish setup": the assistant for a missing entity, the accounts view for a missing account. */
    private finishSetup(): void {
        const first = this.setupGapsShown[0];
        if (!first || first.kind === 'no-entity') {
            this.presentSetup();
            return;
        }
        if (this.currentEntity?.id !== first.entityId) this.onEntityChanged(first.entityId);
        this.selectNavByView('konten');
    }

    /** Close: remember today's gaps, so only a new one brings the banner back. */
    private dismissSetupBanner(): void {
        const fingerprint = setupGapFingerprint(this.setupGapsShown);
        void runAction('patch_user_settings', { patch: { setupBannerDismissed: fingerprint } }, { origin: 'desktop' });
        this._setup_bar.set_revealed(false);
    }

    /** Fill the sidebar entity card from the workspace and show the active entity. */
    private renderEntitySwitcher(): void {
        if (!this.workspace || !this.currentEntity) return;
        this._entity_switcher.setEntities(
            this.workspace.entities.map((e) => ({
                id: e.id,
                name: e.name,
                sub: e.kind === 'privat' ? _('Private') : _('Business'),
            })),
            this.currentEntity.id,
        );
    }

    /** Fill the sidebar year segments (≤4 years) / dropdown from the active entity. */
    private renderYearSwitcher(): void {
        if (!this.currentEntity) return;
        const years = this.currentEntity.years.length ? this.currentEntity.years : [this.currentEntity.defaultYear];
        this._year_switcher.setYears(years, this.currentYear);
        this.renderContextButton();
    }

    /** Show the phone's context button (or the plain view title) and keep its text current. */
    private renderContextButton(): void {
        const text = contextTitle(this.currentEntity?.name, this.currentYear, this.narrowState);
        if (text !== null) this._context_label.set_label(text);
        this._title_stack.set_visible_child_name(text === null ? 'title' : 'context');
    }

    /** Open the entity/year sheet from the context button. */
    private presentContext(): void {
        if (!this.workspace || !this.currentEntity) return;
        const years = this.currentEntity.years.length ? this.currentEntity.years : [this.currentEntity.defaultYear];
        presentContextDialog(
            this,
            {
                entities: this.workspace.entities.map((e) => ({
                    id: e.id,
                    name: e.name,
                    sub: e.kind === 'privat' ? _('Private') : _('Business'),
                })),
                entityId: this.currentEntity.id,
                years,
                year: this.currentYear,
            },
            {
                onEntity: (id) => this.onEntityChanged(id),
                onYear: (year) => {
                    this.onYearChanged(year);
                    this.renderYearSwitcher(); // the sidebar's own segments did not see this choice
                },
                onManage: (action, id) => this.onEntityManage(action, id),
            },
        );
    }

    /** Rebuild the sidebar rows + the content stack for the active entity's visible views. */
    private renderNav(): void {
        if (!this.workspace || !this.currentEntity) return;
        this.clearChildren(this._nav_list);
        this.clearChildren(this._stack);
        this.ported.clear();
        this.navBadges.clear();

        const items = visibleNavItems({
            kind: this.currentEntity.kind,
            hasElster: this.currentEntity.hasElster,
            hasEst: this.currentEntity.hasEst,
            assistant: this.workspace.assistant,
        });

        for (const item of items) {
            this._nav_list.append(this.buildNavRow(item));
            const factory = VIEW_FACTORIES[item.view];
            if (factory) {
                const view = factory();
                this.ported.set(item.view, view);
                if (view instanceof BhHomeView) {
                    view.onModel = (model, entity, year) => this.applyNavBadges(model.counts, entity, year);
                }
                this._stack.add_titled(view, item.view, item.label);
            } else {
                this._stack.add_titled(this.buildPlaceholder(item), item.view, item.label);
            }
        }

        // Selection is left empty here; {@link restoreInitialView} picks STEUER_APP_VIEW, the
        // stored last section, or home once the nav has been rebuilt. Selecting a default row
        // inside renderNav would write home over a stored section before restore can run.
        this.refreshHeaderActions();
    }

    /**
     * Select the initial view for the current entity after the nav has been rebuilt.
     *
     * STEUER_APP_VIEW wins when it names a visible view (dev/testing hook). Otherwise the stored
     * last section is restored if it is still visible; unknown or hidden values fall back to home.
     */
    private restoreInitialView(): void {
        if (!this.workspace || !this.currentEntity) return;
        const items = visibleNavItems({
            kind: this.currentEntity.kind,
            hasElster: this.currentEntity.hasElster,
            hasEst: this.currentEntity.hasEst,
            assistant: this.workspace.assistant,
        });
        const visible = items.map((item) => item.view);
        const wanted = process.env.STEUER_APP_VIEW;
        const view: NavViewId =
            wanted && visible.some((item) => item === wanted)
                ? (wanted as NavViewId)
                : resolveLastSection(this.currentEntity.id, visible, this.lastSection);
        this.selectNavByView(view, { saveLastSection: false });
        // A view asked for by name is an explicit request for THAT view, not for the sidebar —
        // show it on a phone too.
        if (wanted && view === wanted) this._split_view.set_show_content(true);
    }

    /** One sidebar row: icon + title + subtitle, carrying its view id as the widget name. */
    private buildNavRow(item: NavItem): Adw.ActionRow {
        // ActionRow titles/subtitles are Pango markup, so escape the German "&" in labels.
        const row = new Adw.ActionRow({ title: markup(item.label), subtitle: markup(item.sub) });
        row.add_prefix(new Gtk.Image({ iconName: item.icon }));
        row.set_name(item.view);
        row.set_activatable(true);
        // Numbers only (docs/app/mobile-layout.md): the count's meaning is the row's own subtitle.
        const badge = new Gtk.Label({ visible: false, valign: Gtk.Align.CENTER, cssClasses: ['numeric', 'dim-label'] });
        row.add_suffix(badge);
        this.navBadges.set(item.view, badge);
        return row;
    }

    /** Show the open-work counts on the sidebar rows — only for the entity/year still on screen. */
    private applyNavBadges(counts: HomeCounts, entity: AppEntity, year: number): void {
        if (entity !== this.currentEntity || year !== this.currentYear) return;
        const byView = navBadgeCounts(counts);
        for (const [view, label] of this.navBadges) {
            const text = badgeLabel(byView[view as NavViewId] ?? 0);
            label.set_label(text ?? '');
            label.set_visible(text !== null);
        }
    }

    /**
     * Refresh the badges from the Overview's own model. While the Overview is the visible view it
     * reports its load itself (see {@link applyNavBadges}), so only another view needs the read.
     */
    private refreshNavBadges(): void {
        const entity = this.currentEntity;
        const year = this.currentYear;
        if (!entity || this._stack.get_visible_child_name() === 'home') return;
        reads.home(entity, year).then(
            (model) => this.applyNavBadges(model.counts, entity, year),
            (err: unknown) => console.error(`[app] nav badges: ${err instanceof Error ? err.message : err}`),
        );
    }

    /** Placeholder body for a not-yet-ported view (Adwaita status page). */
    private buildPlaceholder(item: NavItem): Gtk.Widget {
        // StatusPage title/description are Pango markup too — escape before interpolating.
        return new Adw.StatusPage({
            iconName: item.icon,
            title: markup(item.label),
            description: markup(
                fmt(
                    _(
                        '“{view}” — this view is being ported to native Adwaita widgets step by step. ' +
                            'It is already available in the web interface (steuer web).',
                    ),
                    { view: item.sub },
                ),
            ),
        });
    }

    private debugText(w: Gtk.Widget): string {
        if (w instanceof Gtk.Label) return w.get_label();
        for (let c = w.get_first_child(); c; c = c.get_next_sibling()) {
            const t = this.debugText(c);
            if (t) return t;
        }
        return '';
    }

    private debugMeasure(): void {
        const limit = Number.parseInt(process.env.STEUER_DEBUG_MEASURE ?? '', 10) || 360;
        const walk = (w: Gtk.Widget, path: string): boolean => {
            const [min] = w.measure(Gtk.Orientation.HORIZONTAL, -1);
            const here = `${path}/${(w as object).constructor.name}${w.get_name() ? `#${w.get_name()}` : ''}`;
            let childOver = false;
            for (let c = w.get_first_child(); c; c = c.get_next_sibling()) {
                if (walk(c, here)) childOver = true;
            }
            if (min > limit && !childOver) {
                const css = w.get_css_classes().join('.');
                const text = w instanceof Gtk.Label ? w.get_label() : this.debugText(w);
                // The allocation too: min > width is the widget that is actually drawn clipped,
                // as opposed to one that merely has no room to spare.
                console.error(`[measure] min=${min} alloc=${w.get_width()} [${css}] «${text}» ${here}`);
            }
            return min > limit;
        };
        walk(this, '');
    }

    private onNavRowSelected(row: Gtk.ListBoxRow): void {
        const view = row.get_name();
        if (!view) return;
        this._stack.set_visible_child_name(view);
        const item = NAV_ITEMS.find((i) => i.view === view);
        this._content_title.set_title(item?.label ?? APP_NAME);
        this._content_title.set_subtitle(item?.sub ?? '');
        this._assistant_panel.setViewContext(item?.label ?? '', item?.sub ?? '');
        if (this._split_view.get_collapsed()) this._split_view.set_show_content(true);
        this.reloadVisibleView();
        this.refreshHeaderActions();
        if (this.saveLastSectionOnSelect && this.currentEntity && this.isNavViewId(view)) {
            this.lastSection.setLastSection(this.currentEntity.id, view);
        }
    }

    /** Whether a string is one of the known view ids. */
    private isNavViewId(value: string): value is NavViewId {
        return NAV_ITEMS.some((item) => item.view === value);
    }

    /** Reload the visible ported view for the active entity/year (no-op for placeholder views). */
    private reloadVisibleView(): void {
        if (!this.currentEntity) return;
        const view = this._stack.get_visible_child_name();
        if (view) this.ported.get(view)?.reload(this.currentEntity, this.currentYear);
        this.refreshNavBadges();
    }

    /** Point the AI panel at the active entity-year (resets its conversation on entity/year change). */
    private syncAssistantContext(): void {
        if (this.currentEntity) this._assistant_panel.setContext(this.currentEntity, this.currentYear);
    }

    /**
     * After the assistant applies an intake proposal (approve-to-apply), the entity's `est` snapshot is
     * stale. Re-read it FRESH from the manifest and reload the visible view so the ESt views reflect the
     * change immediately (the presenters read `entity.est` directly), plus drop the EÜR aggregate cache.
     */
    private refreshEstAfterApply(): void {
        if (!this.currentEntity) return;
        const fresh = reloadEst(this.currentEntity);
        if (fresh) this.currentEntity.est = fresh;
        appSession().invalidate(this.currentEntity.id);
        this.reloadVisibleView();
    }

    private onEntityChanged(id: string): void {
        if (!this.workspace) return;
        const entity = this.workspace.entities.find((e) => e.id === id);
        if (!entity) return;
        this.currentEntity = entity;
        bumpViewEpoch();
        this.sync?.refresh();
        this.currentYear = entity.defaultYear;
        this.renderEntitySwitcher();
        this.renderYearSwitcher();
        this.renderNav();
        this.restoreInitialView();
        this.refreshBanner();
        this.syncAssistantContext();
    }

    private onYearChanged(year: number): void {
        if (!this.currentEntity) return;
        this.currentYear = year;
        bumpViewEpoch(); // another year: the visited views' content is the wrong subject, not just stale
        this.reloadVisibleView();
        this.syncAssistantContext();
    }

    /** Remove every child of a container (ListBox/Stack) — GTK has no single "clear" for these. */
    private clearChildren(container: Gtk.Widget): void {
        let child = container.get_first_child();
        while (child) {
            const next = child.get_next_sibling();
            if (container instanceof Gtk.ListBox) container.remove(child);
            else if (container instanceof Gtk.Stack) container.remove(child);
            child = next;
        }
    }
}
