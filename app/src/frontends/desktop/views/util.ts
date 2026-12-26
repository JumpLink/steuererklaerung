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
import { BhGlossaryHelp } from '../widgets/glossary-help.ts';
import { wrappingLabel } from '../widgets/responsive.ts';
import { onNarrow } from '../widgets/narrow.ts';
import { descriptionCap, kpiColumns, middleEllipsis } from '../widgets/phone-rules.ts';
import { _, _p, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';

import { errorDialog } from './dialogs.ts';
import { markup } from './markup.ts';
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
 * Save already-rendered bytes (PDF Prüf-Datenblatt or USt-VA XML) via a native Save-As dialog:
 * write to the app cache, then copy to the chosen destination and toast. Shared by the Steuer,
 * Steuererklärungs-Assistent + USt-VA views so the export glue lives in one place. `widget`
 * provides the toplevel window for the dialog.
 */
export function saveFileViaDialog(widget: Gtk.Widget, filename: string, bytes: Uint8Array, toastLabel: string): void {
    const dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'steuererklaerung', 'steuer']);
    GLib.mkdir_with_parents(dir, 0o755);
    const path = GLib.build_filenamev([dir, filename]);
    GLib.file_set_contents(path, bytes);
    const dialog = new Gtk.FileDialog({ initialName: filename });
    dialog.save(widget.get_root() as Gtk.Window | null, null, (_s, res) => {
        let dest: Gio.File | null;
        try {
            dest = dialog.save_finish(res);
        } catch {
            return; // cancelled
        }
        if (!dest) return;
        try {
            Gio.File.new_for_path(path).copy(dest, Gio.FileCopyFlags.OVERWRITE, null, null);
            showToast(fmt(_('{what} saved'), { what: toastLabel }));
        } catch (err) {
            void errorDialog(widget, _('Could not save'), errorText(err));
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

/** A right-aligned, tabular amount label, optionally accented (success/error) + emphasised. */
export function amountLabel(value: string, opts: { accent?: 'success' | 'error'; heading?: boolean } = {}): Gtk.Label {
    const classes = ['numeric'];
    if (opts.accent) classes.push(opts.accent);
    if (opts.heading) classes.push('heading');
    return new Gtk.Label({ label: value, cssClasses: classes, valign: Gtk.Align.CENTER });
}

/** One KPI card's data (a headline metric the design shows as a card, not a list row). */
export interface Kpi {
    label: string;
    value: string;
    accent?: 'success' | 'error';
    sub?: string;
    /**
     * Glossary term explained by a "?" beside the label, when Lernmodus is on.
     *
     * A KPI label IS the technical term — "Rohertrag", "Betriebsergebnis" — so this is where a
     * stranger needs the explanation, not in a manual they would have to know to look for.
     */
    help?: string;
}

/** A single Adwaita `.card` KPI tile: dim label · big tabular value (optionally accented) · sub. */
export function kpiCard(k: Kpi): Gtk.Widget {
    const content = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 4,
        marginTop: 14,
        marginBottom: 14,
        marginStart: 16,
        marginEnd: 16,
    });
    // Both captions wrap: a KPI card is as wide as its longest caption, and "fehlende,
    // zurückgebuchte oder geänderte Abbuchungen" on one line made the Verträge card 356 px — wider
    // than a phone screen, which cut the whole view off at the right edge. A desktop card has the
    // room for one line and looks exactly as before.
    const label = wrappingLabel({ label: k.label, xalign: 0, cssClasses: ['dim-label', 'caption'] });
    if (k.help) {
        const row = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 4 });
        row.append(label);
        row.append(new BhGlossaryHelp().explain(k.help));
        content.append(row);
    } else {
        content.append(label);
    }
    content.append(
        new Gtk.Label({
            label: k.value,
            xalign: 0,
            halign: Gtk.Align.START,
            cssClasses: ['title-2', 'numeric', ...(k.accent ? [k.accent] : [])],
        }),
    );
    if (k.sub) content.append(wrappingLabel({ label: k.sub, xalign: 0, cssClasses: ['dim-label', 'caption'] }));
    const card = new Gtk.Box({ cssClasses: ['card'] });
    card.append(content);
    return card;
}

/**
 * A responsive row of KPI cards (design's leading metric row) — up to `max`-up wide, two-up on a
 * phone, one-up in between.
 *
 * The phone rule is a floor AND a ceiling, see {@link kpiColumns}: at 360 px one card per line
 * spends the whole first screen on numbers before any list starts, and a flow box left to itself
 * will fit three of them instead and make none readable.
 */
export function kpiFlow(kpis: Kpi[], max = 4): Gtk.Widget {
    const fb = new Gtk.FlowBox({
        selectionMode: Gtk.SelectionMode.NONE,
        homogeneous: true,
        minChildrenPerLine: 1,
        maxChildrenPerLine: max,
        columnSpacing: 12,
        rowSpacing: 12,
        activateOnSingleClick: false,
    });
    for (const k of kpis) fb.append(kpiCard(k));
    phoneKpiColumns(fb, max);
    return fb;
}

/**
 * Put an EXISTING flow box of KPI cards under the phone's two-up rule.
 *
 * Separate from {@link kpiFlow} because `home-view.ts` — the view the rule was written for, with
 * five cards filling a 360 px screen — builds its own rows: its cards carry a sparkline and a
 * "derivation" click target, so they are not {@link kpiCard}s. The box differs, the rule does not.
 *
 * Only for rows of NUMBERS. The Overview's Categories-and-Liquidity pair is also a two-column flow
 * box and must stay one-up on a phone: those are charts, and half a phone screen is not a chart.
 *
 * Call it once the cards are in: the count decides whether a lone card keeps the full width.
 */
export function phoneKpiColumns(fb: Gtk.FlowBox, max: number): void {
    let count = 0;
    for (let child = fb.get_first_child(); child; child = child.get_next_sibling()) count++;
    onNarrow(fb, (narrow) => {
        const columns = kpiColumns(count, narrow, max);
        fb.set_min_children_per_line(columns.min);
        fb.set_max_children_per_line(columns.max);
    });
}

/**
 * A page's explanatory paragraph as one closed `Adw.ExpanderRow` ("What is this?"), for a phone.
 *
 * Four paragraphs above the list eat the top third of a 360 px screen; they are context the second
 * time you open the page, so they sit one tap away instead. The label wraps freely inside the row.
 */
export function explainerRow(text: string, title: string = _('What is this?')): Adw.ExpanderRow {
    const row = new Adw.ExpanderRow({ title });
    const label = wrappingLabel({ label: text, xalign: 0, cssClasses: ['dim-label'] });
    label.set_margin_top(8);
    label.set_margin_bottom(8);
    label.set_margin_start(12);
    label.set_margin_end(12);
    row.add_row(new Gtk.ListBoxRow({ child: label, activatable: false, selectable: false }));
    return row;
}

/**
 * A group's description under the phone's two-line cap: what {@link descriptionCap} leaves out
 * moves behind a `More about this` expander row, FIRST child of the group, in the
 * {@link explainerRow} mould. On a desktop the full text stays the description, as always.
 *
 * Returns a setter; call it with the group's description on every fill, while the rows are still
 * empty — that keeps the expander the first child (PreferencesGroup only appends) and lets the
 * rows follow it.
 */
export function cappedDescription(group: Adw.PreferencesGroup): { set(text: string | null): void } {
    let text: string | null = null;
    let phone = false;
    let expander: Adw.ExpanderRow | null = null;

    // Called on every fill, and the subscription comes from within: the narrow change is worth as
    // much as the data change. The rows live ABOVE this setter's control, so a flip that happens
    // with rows already filled re-adds the expander BEHIND them — the next fill puts it right.
    const apply = (): void => {
        if (expander) {
            group.remove(expander);
            expander = null;
        }
        const cap = text ? descriptionCap(text, phone) : { shown: null as string | null, rest: null };
        group.set_description(cap.shown);
        if (cap.rest) {
            expander = explainerRow(cap.rest, _('More about this'));
            group.add(expander);
        }
    };

    onNarrow(group, (narrow) => {
        phone = narrow;
        apply();
    });
    return {
        set(next: string | null): void {
            text = next;
            apply();
        },
    };
}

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
 * Tracks the rows appended to an `Adw.PreferencesGroup` so a reload can clear them
 * (PreferencesGroup has no "remove all"). `add` returns the row for convenience.
 */
export class GroupRows {
    private rows: Gtk.Widget[] = [];

    constructor(private readonly group: Adw.PreferencesGroup) {}

    add<T extends Gtk.Widget>(row: T): T {
        this.group.add(row);
        this.rows.push(row);
        return row;
    }

    clear(): void {
        for (const row of this.rows) this.group.remove(row);
        this.rows = [];
    }
}

/**
 * The "there is nothing here" state — with the thing to do about it.
 *
 * Every list in the app answered emptiness with one grey row: `Keine Buchungen in dieser Ansicht`.
 * That is accurate and useless. It reads the same on the first launch, when the answer is "connect
 * an account", as it does under a filter that matched nothing, when the answer is "widen the
 * filter" — and on a fresh install the app is ALL empty lists, so a stranger meets a wall of grey
 * rows telling them nothing is there and nothing else.
 *
 * Deliberately not an `Adw.StatusPage`: inside a PreferencesGroup that renders as a full-height
 * hero where a list row is expected. This is the compact form — icon, headline, one sentence, at
 * most one button.
 */
export function emptyState(opts: {
    icon: string;
    title: string;
    description: string;
    action?: { label: string; run: () => void };
}): Gtk.Widget {
    const box = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 8,
        marginTop: 28,
        marginBottom: 28,
        marginStart: 12,
        marginEnd: 12,
        halign: Gtk.Align.CENTER,
    });
    const image = new Gtk.Image({ iconName: opts.icon, pixelSize: 40 });
    image.add_css_class('dim-label');
    box.append(image);
    box.append(
        new Gtk.Label({
            label: opts.title,
            cssClasses: ['title-4'],
            wrap: true,
            justify: Gtk.Justification.CENTER,
        }),
    );
    box.append(
        new Gtk.Label({
            label: opts.description,
            cssClasses: ['dim-label'],
            wrap: true,
            justify: Gtk.Justification.CENTER,
            maxWidthChars: 44,
        }),
    );
    if (opts.action) {
        const button = new Gtk.Button({ label: opts.action.label, halign: Gtk.Align.CENTER, marginTop: 6 });
        button.add_css_class('pill');
        button.add_css_class('suggested-action');
        button.connect('clicked', opts.action.run);
        box.append(button);
    }
    return box;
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
 * `load` (sync or async — sync throws are caught too) feeds `fill`, which fills + shows `content`. A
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
    fill: (data: T) => void;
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
            timed(`${label} fill`, () => opts.fill(data));
            filledAt.set(opts.stack, epoch);
            opts.stack.set_visible_child_name('content');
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

    const buttons: Gtk.Button[] = [];
    if (remedy?.action) {
        const { label, run } = remedy.action;
        const button = new Gtk.Button({ label });
        button.add_css_class('pill');
        button.add_css_class('suggested-action');
        button.connect('clicked', () => run(page));
        buttons.push(button);
    }
    // Not offered next to a remedy that FIXES the cause: retrying a Paperless setup that has not
    // happened yet just reproduces the same error, and two buttons of which one is known useless
    // is worse than one.
    if (retry && !remedy?.action) {
        const again = new Gtk.Button({ label: _('Try again') });
        again.add_css_class('pill');
        again.add_css_class('suggested-action');
        again.connect('clicked', retry);
        buttons.push(again);
    }
    if (buttons.length === 0) {
        page.set_child(null);
        return;
    }
    const row = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 12, halign: Gtk.Align.CENTER });
    for (const b of buttons) row.append(b);
    page.set_child(row);
}
