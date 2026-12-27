/**
 * Shared helpers for the native views (loading/stack handling, row tracking, label formatting).
 *
 * Every ported view follows the same shape: a `Gtk.Stack` with loading / error / content pages,
 * filled by clearing-and-re-adding rows into `Adw.PreferencesGroup`s on each `reload`. These
 * helpers capture that so the view classes stay about their data.
 */

import Adw from '@girs/adw-1';
import Gtk from '@girs/gtk-4.0';
import Gio from '@girs/gio-2.0';
import GLib from '@girs/glib-2.0';
import { showToast } from '../toast.ts';
import { isDmsUnsupported, isManifestMissing, isPaperlessSetupRequired } from '../../../core/lib/errors.ts';
import { navigateTo } from '../nav.ts';
import { stopwatch, timed } from '@steuererklaerung/shared';
import { onNarrow } from '../widgets/narrow.ts';
import { middleEllipsis } from '../widgets/phone-rules.ts';
import { _, _p, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';

import { errorDialog } from './dialogs.ts';
import { markup } from './markup.ts';
import { BhAbhilfeKnopf } from './abhilfe-knopf.ts';
export { markup };

/**
 * Who is operating this app — recorded as the author of a decision that the store keeps forever
 * (a sign-off's `signedBy`, a manual reclassification's `decidedBy`).
 *
 * A desktop app has exactly one person in front of it, so the desktop session IS the answer; the
 * CLI asks for it explicitly (`--by`) because a script has no such person. It used to be a
 * compiled-in first name, which stamped one developer's name onto every user's audit trail.
 */
export function currentOperator(): string {
    return GLib.get_real_name() || GLib.get_user_name() || 'unbekannt';
}

/**
 * Save already-rendered bytes (a PDF, an XML) where the person chooses. The content goes to the chosen file
 * directly and not as a copy of a local one: on a phone the destination is a document without a path.
 */
export function saveFileViaDialog(widget: Gtk.Widget, filename: string, bytes: Uint8Array, what: string): void {
    const dialog = new Gtk.FileDialog({ initialName: filename });
    const failed = (err: unknown): void => {
        if (err instanceof GLib.Error && err.matches(Gtk.DialogError, Gtk.DialogError.DISMISSED)) return;
        void errorDialog(widget, _('Could not save'), errorText(err));
    };
    dialog.save(widget.get_root() as Gtk.Window | null, null, (_dialog, chosen) => {
        try {
            const file = dialog.save_finish(chosen);
            if (!file) return;
            const flags = Gio.FileCreateFlags.REPLACE_DESTINATION;
            file.replace_contents_bytes_async(new GLib.Bytes(bytes), null, false, flags, null, (_file, written) => {
                try {
                    file.replace_contents_finish(written);
                    showToast(fmt(_('{what} saved'), { what }));
                } catch (err) {
                    failed(err);
                }
            });
        } catch (err) {
            failed(err);
        }
    });
}

/** Month abbreviations, 1-based (index 0 unused) so `MONTHS[isoMonth]` reads directly — translated, unlike
 * the kernel's German list in `core/lib/format.ts`, which CLI and MCP output keep using. */
export const MONTHS = [
    '',
    _p('month abbreviation', 'Jan'),
    _p('month abbreviation', 'Feb'),
    _p('month abbreviation', 'Mar'),
    _p('month abbreviation', 'Apr'),
    _p('month abbreviation', 'May'),
    _p('month abbreviation', 'Jun'),
    _p('month abbreviation', 'Jul'),
    _p('month abbreviation', 'Aug'),
    _p('month abbreviation', 'Sep'),
    _p('month abbreviation', 'Oct'),
    _p('month abbreviation', 'Nov'),
    _p('month abbreviation', 'Dec'),
];

/**
 * A row whose subtitle reports a FILE PATH, phone-shaped: one line cut through the middle
 * ({@link middleEllipsis}), the full value in the row's tooltip. On a desktop the subtitle keeps
 * the value it always had, wrapped.
 *
 * Returns a setter for the RAW line (entry + `{path}` placeholders); this helper escapes it for
 * Pango itself, so the tooltip can hold the unescaped reading. Pass `value` for what the tooltip
 * should say instead of the line — Settings passes the path alone where the line also carries a
 * timestamp.
 */
export function pathSubtitle(row: Adw.ActionRow): { set(line: string, value?: string | null): void } {
    let line: string | null = null;
    let value: string | null = null;
    let narrow = false;

    const apply = (): void => {
        if (!line) {
            // Subtitle and tooltip have no null on this type — the empty string clears both.
            row.set_subtitle('');
            row.set_tooltip_text('');
            return;
        }
        // The wide subtitle stays markup-escaped the way every other row's is; the phone variant
        // is cut on the raw text first, so the separator stands where the directory was. The cut
        // is a guess at the row's real width — one line is the guarantee, libadwaita trims the
        // rest if the window is even narrower.
        row.set_subtitle(markup(narrow ? middleEllipsis(line) : line));
        row.set_subtitle_lines(narrow ? 1 : 0);
        // Plain text, not markup: GTK tooltips are not parsed as Pango.
        row.set_tooltip_text(narrow ? (value ?? line) : null);
    };

    onNarrow(row, (next) => {
        narrow = next;
        apply();
    });
    return {
        set(nextLine: string, nextValue?: string | null): void {
            line = nextLine;
            value = nextValue ?? null;
            apply();
        },
    };
}

/**
 * The rows of a group or of an expander that come from the data, so that a reload can take them out
 * again (neither has a "remove all"). Rows from the template stay; those that belong below the data
 * are named as `last`, because both only append.
 */
export class GroupRows {
    private rows: Gtk.Widget[] = [];

    constructor(
        private readonly group: Adw.PreferencesGroup | Adw.ExpanderRow,
        private readonly last: readonly Gtk.Widget[] = [],
    ) {}

    /** Put these rows in place of the ones before. */
    fill(rows: Gtk.Widget[]): void {
        this.clear();
        for (const row of this.last) this.group.remove(row);
        for (const row of rows) this.add(row);
        for (const row of this.last) this.append(row);
    }

    add<T extends Gtk.Widget>(row: T): T {
        this.append(row);
        this.rows.push(row);
        return row;
    }

    clear(): void {
        for (const row of this.rows) this.group.remove(row);
        this.rows = [];
    }

    private append(row: Gtk.Widget): void {
        if (this.group instanceof Adw.ExpanderRow) this.group.add_row(row);
        else this.group.add(row);
    }
}

/**
 * `STEUER_APP_SCROLL=end|0..1` (dev/testing hook): scroll a view after it is built.
 *
 * Views in this app are routinely taller than any window a headless compositor grants, so their
 * lower half is not screenshottable at all otherwise — and "capture one widget" is unavailable
 * until the @gjsify/devtools pin catches up with the scope-reading fix.
 *
 * On idle, because the content has just been appended and the adjustment's upper bound is only
 * correct once it has been allocated.
 */
export function applyScrollHook(scroller: Gtk.ScrolledWindow): void {
    const raw = process.env.STEUER_APP_SCROLL;
    if (!raw) return;
    const fraction = raw === 'end' ? 1 : Number.parseFloat(raw);
    if (!Number.isFinite(fraction)) {
        console.error(`[app] STEUER_APP_SCROLL="${raw}" ist weder "end" noch eine Zahl zwischen 0 und 1.`);
        return;
    }
    GLib.idle_add(GLib.PRIORITY_LOW, () => {
        const adj = scroller.get_vadjustment();
        adj.set_value(Math.max(0, Math.min(1, fraction)) * (adj.get_upper() - adj.get_page_size()));
        return GLib.SOURCE_REMOVE;
    });
}

/**
 * `STEUER_APP_SCROLL=<name>` (dev/testing hook): scroll the nearest scroller so `widget` sits at its top —
 * for a section that loads after its view, where `end` or a fraction lands somewhere else. A short delay
 * rather than idle: the section is appended after an async load and needs its allocation first.
 */
export function applyScrollToHook(widget: Gtk.Widget, name: string): void {
    if (process.env.STEUER_APP_SCROLL !== name) return;
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
        const scroller = widget.get_ancestor(Gtk.ScrolledWindow.$gtype) as Gtk.ScrolledWindow | null;
        const content = scroller?.get_child();
        if (scroller && content) {
            const [ok, rect] = widget.compute_bounds(content);
            if (ok) scroller.get_vadjustment().set_value(Math.max(0, rect.get_y() - 12));
        }
        return GLib.SOURCE_REMOVE;
    });
}

/** Take every child out of a box. */
export function clearChildren(box: Gtk.Box): void {
    for (let child = box.get_first_child(); child; child = box.get_first_child()) box.remove(child);
}

/** Say in the banner of a page what is wrong. The text is shown as it is: the banner has no markup. */
export function revealBanner(banner: Adw.Banner, text: string): void {
    banner.set_title(text);
    banner.set_revealed(true);
}

/** Monotonic token so a slow load that resolves after the entity/year changed is ignored. */
export class LoadToken {
    private n = 0;
    next(): number {
        return ++this.n;
    }
    get current(): number {
        return this.n;
    }
}

/**
 * Bumped by the window whenever what a view shows is a different SUBJECT (another entity or year,
 * or a re-read workspace). Content built before the bump is wrong for the new subject and must not
 * be shown while the reload runs; content from the same epoch is merely possibly stale.
 */
let viewEpoch = 0;
export function bumpViewEpoch(): void {
    viewEpoch++;
}

/** The epoch in which each stack last showed `content` — see {@link loadIntoStack}. */
const filledAt = new WeakMap<Gtk.Stack, number>();

/**
 * Drive a view's loading → content/error transition for one `reload`.
 *
 * Stale-while-revalidate: a stack that already shows content for the current subject keeps showing
 * it while `load` runs and is refreshed in place when the data arrives — switching back to a visited
 * page costs a redraw, not a spinner. Only a cold stack (first visit, new entity/year, or after an
 * error) shows the `loading` page. If the background refresh fails, the old content stays and a toast
 * says so; a cold failure shows the `error` page with the message.
 *
 * `load` (sync or async — sync throws are caught too) feeds `fill`, which fills + shows `content`, or
 * the page it names instead ("this entity does not invoice"). A
 * stale result (a newer reload bumped the token) is dropped. Failures log `[app] <errorContext>: …`
 * and keep the app running.
 *
 * With STEUER_DEBUG_TIMING=1 each call logs how long `load` and `fill` took and when the page was
 * ready, labelled by `errorContext`.
 *
 * Requires the app's main loop to be driven by `Adw.Application.runAsync()` (see app/main.ts): under
 * the synchronous `run()` the GJS promise-job queue isn't flushed for a purely synchronous load, so
 * the `.then` below would never fire and the view would hang on its spinner.
 */
export function loadIntoStack<T>(opts: {
    stack: Gtk.Stack;
    errorPage: Adw.StatusPage;
    token: LoadToken;
    errorContext: string;
    load: () => Promise<T> | T;
    fill: (data: T) => string | void;
}): void {
    const warm = filledAt.get(opts.stack) === viewEpoch && opts.stack.get_visible_child_name() === 'content';
    if (!warm) opts.stack.set_visible_child_name('loading');
    const token = opts.token.next();
    const label = `view ${opts.errorContext}${warm ? ' (warm)' : ''}`;
    const total = stopwatch(`${label} → ready`);
    const epoch = viewEpoch;
    Promise.resolve()
        .then(() => timed(`${label} load`, opts.load))
        .then((data) => {
            if (token !== opts.token.current) return; // superseded by a newer reload
            const page = timed(`${label} fill`, () => opts.fill(data)) ?? 'content';
            filledAt.set(opts.stack, epoch);
            opts.stack.set_visible_child_name(page);
            total();
        })
        .catch((err: unknown) => {
            if (token !== opts.token.current) return;
            console.error(`[app] ${opts.errorContext}: ${err instanceof Error ? err.message : err}`);
            if (warm && filledAt.get(opts.stack) === viewEpoch) {
                showToast(_('Could not refresh — showing the previous data'));
                return;
            }
            filledAt.delete(opts.stack);
            // The retry re-runs THIS call with the same opts, so the button is available on every
            // failure without a single view having to wire one. Most failures here are a timed-out
            // Paperless fetch or a network blip; the answer to those is "try again", and an error
            // page whose only option is to navigate away makes the user rebuild their context to
            // ask the same question a second time.
            applyRemedy(opts.errorPage, err, () => loadIntoStack(opts));
            opts.stack.set_visible_child_name('error');
        });
}

/**
 * A failure the user can actually do something about, and the door that does it.
 *
 * Error text used to reach the status page verbatim — including messages written for a terminal,
 * which is how "Run \"steuer setup_paperless_fields\" to create and register IDs" ended up as the whole
 * answer the app gave on its USt-VA tab. A GUI naming a command line is a dead end: the remedy
 * exists, it just has no door.
 *
 * Sitting in {@link loadIntoStack} rather than in one view, because all 19 loading views route
 * their failures through it — a condition recognised here is answered everywhere at once.
 */
interface ErrorRemedy {
    title: string;
    description: string;
    action?: { label: string; run: (from: Gtk.Widget) => void };
}

/** Map a thrown value to what the status page should say and offer. */
function remedyFor(err: unknown): ErrorRemedy | null {
    if (isManifestMissing(err)) {
        return {
            title: _('Not set up yet'),
            description: _(
                'There is no configuration yet. The assistant creates it — entity, Steuernummer (tax number) ' +
                    'and where the data should live.',
            ),
            action: { label: _('Start setup'), run: (from) => from.activate_action('win.setup', null) },
        };
    }
    if (isDmsUnsupported(err)) {
        return {
            title: fmt(_('{capability} needs Paperless'), { capability: err.capability }),
            description: `${err.message} ${_('Receipt management can be switched in the settings.')}`,
            action: { label: _('Go to settings'), run: (from) => navigateTo(from, 'settings') },
        };
    }
    if (isPaperlessSetupRequired(err)) {
        return {
            title: _('Paperless is not set up yet'),
            description: _(
                'Paperless lacks the document types and custom fields the figures are read from. ' +
                    'They can be created in the settings.',
            ),
            action: { label: _('Go to settings'), run: (from) => navigateTo(from, 'settings') },
        };
    }
    return null;
}

/**
 * The status page's own title, kept so a remedy can borrow the headline and give it back.
 *
 * Views word their error page themselves ("Fristen konnten nicht geladen werden"); a remedy that
 * overwrote that with a fixed string would make every later, unrelated failure wear the wrong
 * headline. Captured on first use, restored whenever no remedy applies.
 */
const originalTitle = new WeakMap<Adw.StatusPage, string>();

/**
 * Put the failure on the status page — with its door when there is one.
 *
 * The title and the child are RESET on every call, not only set: a status page is reused across
 * reloads, so a leftover "Zu den Einstellungen" button under an unrelated network error would send
 * the user somewhere that cannot help.
 */
export function applyRemedy(page: Adw.StatusPage, err: unknown, retry?: () => void): void {
    const message = errorText(err);
    const remedy = remedyFor(err);
    if (!originalTitle.has(page)) originalTitle.set(page, page.get_title() ?? _('Could not load'));
    // StatusPage.description is parsed as Pango markup (no use-markup toggle) — escape it.
    page.set_description(markup(remedy ? remedy.description : message));
    page.set_title(remedy ? remedy.title : (originalTitle.get(page) ?? _('Could not load')));

    // "Try again" is not offered next to a remedy that FIXES the cause: retrying a Paperless setup that
    // has not happened yet just reproduces the same error, and two buttons of which one is known useless
    // is worse than one.
    const { action } = remedy ?? {};
    const way = action
        ? { label: action.label, run: () => action.run(page) }
        : retry && { label: _('Try again'), run: retry };
    page.set_child(way ? new BhAbhilfeKnopf(way.label, way.run) : null);
}

/** Call `stop` when `widget` is taken out of its window, for what would otherwise run on without it. */
export function onGone(widget: Gtk.Widget, stop: () => void): void {
    widget.connect('notify::root', () => {
        if (!widget.get_root()) stop();
    });
}
