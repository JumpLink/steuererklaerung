/**
 * <BhEinstellungenView> — the Einstellungen view: VIEW + EDIT the tax/config values that otherwise
 * live only in the gitignored JSON (steuererklaerung.json + the per-entity elster/est config).
 *
 * Two layers:
 * - GLOBAL (built once): the assistant's rows + MCP exposure (master · allow-write · per
 *   group), persisted to steuererklaerung.json via saveAppSettings — a save failure surfaces in the banner.
 * - PER-ENTITY (rebuilt on every reload, gated by the active entity): Beleg-Verwaltung + Rechnung­stellung
 *   for every entity; Betrieb + Umsatzsteuer + Jahresabschluss-Anpassungen for business entities
 *   (hasElster); Person + Lohnsteuerbescheinigung + Vorsorge + Werbungskosten + Entlastungsbetrag
 *   (§24b) for the privat entity (hasEst, for the ACTIVE YEAR).
 *
 * The shell owns the view class + nav wiring, the global rows, and the per-entity orchestration; each
 * per-entity SECTION is a module under ./einstellungen/ (dms-invoicing · betrieb-ust · abschluss ·
 * privat) that builds its groups through the shared {@link SettingsHost} save contract. All edits go
 * through the data/settings.ts wrappers (never core directly). A programmatic fill must not persist —
 * it is guarded by `_filling`. After an est/elster save the shared EÜR aggregate cache is dropped so
 * the tax views recompute; a failure shows in the banner (never crashes), a success toasts.
 */

import { engineConnection, probeEngine } from '../../../core/actions/assistant/engine-status.ts';
import Adw from '@girs/adw-1';
import GLib from '@girs/glib-2.0';
import Gtk from '@girs/gtk-4.0';
import GObject from '@girs/gobject-2.0';

import Template from './einstellungen-view.blp';
import {
    MCP_GROUPS,
    manifestRevision,
    loadSettings,
    saveSettings,
    loadElster,
    loadEst,
    type AppSettings,
    type McpGroup,
} from '../data/settings.ts';
import { isAssistantEnabled } from '../../../core/config/index.ts';
import { ASSISTANT_AUTONOMY_LEVELS, type AssistantAutonomy } from '../../../core/config/schema/app-settings.ts';
import { isManifestMissing } from '../../../core/lib/errors.ts';
import { appSession } from '../data/session.ts';
import type { AppEntity } from '../entities.ts';
import { plainActionRow } from './plain-rows.ts';
import { applyScrollHook, applyScrollToHook, markup } from './util.ts';
import { showToast } from '../toast.ts';
import { BhMcpClientsDialog } from './mcp-clients-dialog.ts';
import type { SettingsHost } from './einstellungen/rows.ts';
import { buildDmsGroup, buildInvoicingGroup } from './einstellungen/dms-invoicing.ts';
import { buildBelegeMailGroup } from './einstellungen/belege-mail.ts';
import { buildBackupGroup, buildGeneralGroup } from './einstellungen/allgemein.ts';
import { DevicesGroup } from './einstellungen/geraete.ts';
import { buildMailGroup } from './einstellungen/mail-versand.ts';
import { BhMailVorlagenGroup } from './einstellungen/mail-vorlagen-group.ts';
import { BhKinderGroup } from './einstellungen/kinder-group.ts';
import { buildLandSteuerGroup } from './einstellungen/land-steuer.ts';
import { BhKlassifizierungGroup } from './einstellungen/klassifizierung-group.ts';
import { BhAnlagenGroup } from './einstellungen/anlagen-group.ts';
import { BhBetriebGroup } from './einstellungen/betrieb-group.ts';
import { BhBetriebsaufgabeGroup } from './einstellungen/betriebsaufgabe-group.ts';
import { BhGewerbeGroup } from './einstellungen/gewerbe-group.ts';
import { BhPrivatanteileGroup } from './einstellungen/privatanteile-group.ts';
import { BhSonderbetriebsausgabenGroup } from './einstellungen/sonderbetriebsausgaben-group.ts';
import { BhUstGroup } from './einstellungen/ust-group.ts';
import { BhVorsteuerOhneZahlungGroup } from './einstellungen/vorsteuer-ohne-zahlung-group.ts';
import { BhAbzuegeGroup } from './einstellungen/abzuege-group.ts';
import { BhEntlastungGroup } from './einstellungen/entlastung-group.ts';
import { BhLohnGroup } from './einstellungen/lohn-group.ts';
import { BhPersonGroup } from './einstellungen/person-group.ts';
import { BhVorsorgeGroup } from './einstellungen/vorsorge-group.ts';
import { BhWerbungskostenGroup } from './einstellungen/werbungskosten-group.ts';
import { _, _p, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';

/**
 * The label of each MCP tool group — what the settings page shows next to the switch.
 *
 * A group is a DOMAIN, and a group holds the tools of that domain — the generated tools of the
 * catalog actions that serve it. So the label names the domain, not the file.
 */
const GROUP_LABEL: Record<McpGroup, string> = {
    dms: _('Documents (DMS)'),
    paperless: 'Paperless (DMS)',
    qonto: 'Qonto (Bank)',
    transactions: _p('MCP tool group', 'Transactions'),
    reconcile: _p('auto-matching', 'Matching'),
    documentWorkflow: _('Document workflow'),
    crossSystem: 'Cross-System',
    elster: 'ELSTER',
    invoices: _('Invoices (self)'),
    contacts: _('Contacts'),
    contracts: _('Contracts'),
    workspace: _p('MCP tool group', 'Workspace & settings'),
    projects: _p('MCP tool group', 'Projects & time tracking'),
    filing: _p('MCP tool group', 'ELSTER filing'),
    financing: _p('MCP tool group', 'Financing & budget'),
};

export class BhEinstellungenView extends Adw.Bin {
    declare private _scroller: Gtk.ScrolledWindow;
    declare private _save_banner: Adw.Banner;
    declare private _general_group: Adw.PreferencesGroup;
    declare private _backup_group: Adw.PreferencesGroup;
    declare private _devices_group: Adw.PreferencesGroup;
    declare private _entity_groups: Gtk.Box;
    declare private _lernmodus_group: Adw.PreferencesGroup;
    declare private _sync_group: Adw.PreferencesGroup;
    /** Asks again whether the assistant can answer; set once the rows are built. */
    private refreshConnection: (() => void) | null = null;
    declare private _assistant_group: Adw.PreferencesGroup;
    declare private _mcp_group: Adw.PreferencesGroup;
    declare private _groups_group: Adw.PreferencesGroup;

    static {
        GObject.registerClass(
            {
                GTypeName: 'BhEinstellungenView',
                Template,
                InternalChildren: [
                    'scroller',
                    'save_banner',
                    'general_group',
                    'backup_group',
                    'devices_group',
                    'entity_groups',
                    'lernmodus_group',
                    'sync_group',
                    'assistant_group',
                    'mcp_group',
                    'groups_group',
                ],
            },
            this,
        );
    }

    private settings: AppSettings | null = null;
    private globalBuilt = false;
    private userBuilt = false;
    private devices: DevicesGroup | null = null;
    private entity: AppEntity | null = null;
    private year = new Date().getFullYear();
    /** True while programmatically populating rows — suppresses the notify/apply-driven persist. */
    private filling = false;
    /** Manifest state the entity groups were filled from — see the staleness guard in saveWith. */
    private revision: string | null = null;

    /** The save/banner/filling seam the per-entity section modules build through. */
    private readonly host: SettingsHost = {
        isFilling: () => this.filling,
        banner: (message) => this.banner(message),
        saveWith: (fn, opts) => this.saveWith(fn, opts),
    };

    /**
     * Reload for the active entity/year: build the global rows once, then (re)build the per-entity
     * groups. Settings are global; the config groups are entity/year scoped, so they rebuild each time.
     */
    reload(entity: AppEntity, year: number): void {
        this.entity = entity;
        this.year = year;
        if (!this.userBuilt) {
            // Independent of the manifest — see einstellungen/allgemein.ts.
            buildGeneralGroup(this._general_group, () => this.refreshAssistantGroup());
            buildBackupGroup(this._backup_group);
            this.devices = new DevicesGroup(this._devices_group);
            this.userBuilt = true;
        } else this.devicesChanged();
        this.buildGlobalRows();
        this.buildEntityGroups(entity, year);
        applyScrollHook(this._scroller);
        applyScrollToHook(this._assistant_group, 'assistant');
    }

    showDevices(): void {
        // After the page is laid out: before that every group is at the top.
        GLib.idle_add(GLib.PRIORITY_LOW, () => {
            const viewport = this._scroller.get_child();
            if (viewport instanceof Gtk.Viewport) viewport.scroll_to(this._devices_group, null);
            return GLib.SOURCE_REMOVE;
        });
    }

    devicesChanged(): void {
        this.devices?.refresh();
    }

    /**
     * Whether the assistant can answer, and a button that finds out for sure.
     *
     * "Nobody is logged in" is the usual state on a fresh installation, and it has to be readable here before
     * anybody types a question and waits for a failure.
     */
    private connectionRow(): { row: Adw.ActionRow; refresh: () => void } {
        const row = plainActionRow({ title: _('Connection'), subtitleLines: 0 });
        // Counts the answers that are still wanted: a test result is a more recent fact than the look before it.
        let asked = 0;
        const refresh = (): void => {
            const mine = ++asked;
            row.set_subtitle(_('Looking …'));
            void engineConnection().then((connection) => {
                if (mine !== asked) return;
                row.set_subtitle(
                    {
                        connected: _('An AI provider is connected.'),
                        none: _('No AI provider is connected yet. Open the assistant to connect one.'),
                        'no-agent': _('The assistant is not set up yet. Open it to begin.'),
                        unknown: _('Not tested yet.'),
                    }[connection],
                );
            });
        };

        const test = new Gtk.Button({ label: _('Test connection'), valign: Gtk.Align.CENTER });
        test.set_tooltip_text(_('Asks the AI a tiny question, which may cost a fraction of a cent.'));
        test.connect('clicked', () => {
            const mine = ++asked;
            test.set_sensitive(false);
            test.set_label(_('Testing …'));
            probeEngine()
                .then((result) => {
                    if (mine === asked) row.set_subtitle(result.message);
                })
                .finally(() => {
                    test.set_sensitive(true);
                    test.set_label(_('Test connection'));
                });
        });
        row.add_suffix(test);
        return { row, refresh };
    }

    /** A row that opens one of the assistant's own dialogs, beside the chat. */
    private assistantLinkRow(title: string, subtitle: string, action: string): Adw.ActionRow {
        const row = plainActionRow({ title, subtitle, activatable: true });
        row.add_suffix(new Gtk.Image({ iconName: 'go-next-symbolic' }));
        row.connect('activated', () => {
            row.activate_action(action, null);
        });
        return row;
    }

    /**
     * The assistant's group: only for somebody who switched it on (General). The rows ask and start nothing
     * before that.
     */
    private refreshAssistantGroup(): void {
        const enabled = isAssistantEnabled();
        this._assistant_group.set_visible(enabled);
        if (enabled) this.refreshConnection?.();
    }

    // ── Global settings (assistant + MCP) — built once ────────────────────────────────────────────

    private buildGlobalRows(): void {
        if (this.globalBuilt) return;
        let s: AppSettings;
        try {
            s = loadSettings();
        } catch (err) {
            this.banner(fmt(_('Settings not available: {error}'), { error: msg(err) }));
            return; // leave globalBuilt false so a later reload can retry
        }
        this.settings = s;

        this._lernmodus_group.add(
            this.switchRow(
                _('Learning mode'),
                _('Shows a “?” next to technical terms — Overview, Reports, USt-VA (VAT return) and the master data'),
                s.lernmodus,
                (on) => {
                    s.lernmodus = on;
                },
            ),
        );
        this._sync_group.add(
            this.switchRow(
                _('Sync automatically'),
                _('At start-up and then at fixed intervals, without blocking the view'),
                s.sync.enabled,
                (on) => {
                    s.sync.enabled = on;
                },
            ),
        );
        const intervals: [string, string, 'invoicesMinutes' | 'transactionsMinutes' | 'paperlessMinutes', number][] = [
            [_('Invoices (Qonto)'), _('Minutes, at least 5; 0 = off'), 'invoicesMinutes', 5],
            [_('Transactions (Qonto)'), _('Minutes, at least 15 (rate limit); 0 = off'), 'transactionsMinutes', 15],
            [_('Receipts (Paperless)'), _('Minutes, at least 5; 0 = off'), 'paperlessMinutes', 5],
        ];
        for (const [title, subtitle, key] of intervals) {
            this._sync_group.add(this.minutesRow(title, subtitle, s.sync[key], (n) => (s.sync[key] = n)));
        }
        // The on/off switch is per user (General); what is here is only shown while it is on. The MCP group below
        // stays: that is other people's clients, not the app's own assistant.
        const connection = this.connectionRow();
        this.refreshConnection = connection.refresh;
        this._assistant_group.add(connection.row);
        this._assistant_group.add(
            this.assistantLinkRow(
                _('AI providers'),
                _('Connect one, or remove one you no longer want to use'),
                'win.assistant-providers',
            ),
        );
        this._assistant_group.add(this.autonomyRow(s));
        this._assistant_group.add(
            this.assistantLinkRow(
                _('Conversations'),
                _('Read or delete what you have asked so far'),
                'win.assistant-conversations',
            ),
        );
        this.refreshAssistantGroup();
        this._mcp_group.add(
            this.switchRow(
                _('MCP server for external agents'),
                _('Claude, Cursor, VS Code … — your own client, connected to this app'),
                s.mcp.enabled,
                (on) => {
                    s.mcp.enabled = on;
                },
            ),
        );
        this._mcp_group.add(
            this.switchRow(
                _('Allow writing tools'),
                _('Expose mutating MCP tools (default: read-only)'),
                s.mcp.allowWrite,
                (on) => {
                    s.mcp.allowWrite = on;
                },
            ),
        );
        const connect = new Adw.ButtonRow({ title: _('Connect an external agent …') });
        connect.connect('activated', () => new BhMcpClientsDialog().present(this));
        this._mcp_group.add(connect);
        for (const group of MCP_GROUPS) {
            this._groups_group.add(
                this.switchRow(markup(GROUP_LABEL[group]), null, s.mcp.groups[group], (on) => {
                    s.mcp.groups[group] = on;
                }),
            );
        }
        this.globalBuilt = true;
    }

    /** How far the assistant may act on its own (ADR 0008); applies the next time the pane starts. */
    private autonomyRow(s: AppSettings): Adw.ComboRow {
        const levels = ASSISTANT_AUTONOMY_LEVELS;
        const labels: Record<AssistantAutonomy, string> = {
            autonomous: _('Ask only before big steps'),
            'confirm-writes': _('Ask before every change'),
            'read-only': _('Read only — no changes at all'),
            full: _('Never ask'),
        };
        const row = new Adw.ComboRow({
            title: _('May change things'),
            // The choice below the title: beside it a phone has room for three dots only.
            useSubtitle: true,
            model: Gtk.StringList.new(levels.map((l) => labels[l])),
        });
        row.set_selected(Math.max(0, levels.indexOf(s.assistant.autonomy)));
        row.connect('notify::selected', () => {
            s.assistant.autonomy = levels[row.get_selected()] ?? 'autonomous';
            this.persistSettings();
        });
        return row;
    }

    /** A switch row whose toggle applies `set(on)` to the app settings, then persists to steuererklaerung.json. */
    private switchRow(
        title: string,
        subtitle: string | null,
        active: boolean,
        set: (on: boolean) => void,
    ): Adw.SwitchRow {
        const row = new Adw.SwitchRow({ title });
        if (subtitle) row.set_subtitle(subtitle);
        row.set_active(active); // set before connecting so this doesn't trigger a save
        row.connect('notify::active', () => {
            set(row.get_active());
            this.persistSettings();
        });
        return row;
    }

    private minutesRow(title: string, subtitle: string, value: number, set: (n: number) => void): Adw.SpinRow {
        const row = new Adw.SpinRow({
            title,
            subtitle,
            adjustment: new Gtk.Adjustment({ lower: 0, upper: 1440, stepIncrement: 5, pageIncrement: 15, value }),
        });
        row.connect('notify::value', () => {
            set(Math.round(row.get_value()));
            this.persistSettings();
        });
        return row;
    }

    private persistSettings(): void {
        if (!this.settings) return;
        try {
            saveSettings(this.settings);
            this._save_banner.set_revealed(false);
        } catch (err) {
            this.banner(fmt(_('Could not save: {error}'), { error: msg(err) }));
        }
    }

    // ── Per-entity config groups — rebuilt on every reload ────────────────────────────────────────

    private buildEntityGroups(entity: AppEntity, year: number): void {
        this.filling = true;
        // Stamp the manifest state the widgets are about to be filled FROM, so saveWith can tell
        // whether someone else moved it since.
        this.revision = manifestRevision();
        try {
            this.clearBox(this._entity_groups);

            // A) Every entity: country + tax switch first (it decides which groups follow), then
            //    document management + invoicing back-ends.
            try {
                this._entity_groups.append(buildLandSteuerGroup(this.host, entity));
                this._entity_groups.append(buildDmsGroup(this.host, entity));
                this._entity_groups.append(buildBelegeMailGroup(this.host, entity, this));
                this._entity_groups.append(buildInvoicingGroup(this.host, entity));
                if (entity.kind !== 'privat') {
                    this._entity_groups.append(buildMailGroup(this.host, entity, this));
                    this._entity_groups.append(new BhMailVorlagenGroup(this.host, entity, this));
                }
            } catch (err) {
                // No manifest yet is the first-run state, already explained by the page itself.
                if (!isManifestMissing(err)) {
                    this.banner(fmt(_('Could not read connections: {error}'), { error: msg(err) }));
                }
            }

            // B) Business entities: Betrieb + Umsatzsteuer + Jahresabschluss-Anpassungen from the ELSTER config.
            if (entity.hasElster) {
                try {
                    const elster = loadElster(entity);
                    this._entity_groups.append(new BhBetriebGroup(this.host, entity, elster));
                    this._entity_groups.append(new BhUstGroup(this.host, entity, elster));
                    this._entity_groups.append(new BhGewerbeGroup(this.host, entity, elster));
                    this._entity_groups.append(new BhAnlagenGroup(this.host, entity, elster));
                    this._entity_groups.append(new BhPrivatanteileGroup(this.host, entity, elster));
                    this._entity_groups.append(new BhVorsteuerOhneZahlungGroup(this.host, entity, elster));
                    // The counterparty knowledge that classifies a booking with no receipt — the
                    // part of the app that stands in for the AI, and until now the one part of the
                    // config only a terminal or an agent could write.
                    this._entity_groups.append(new BhKlassifizierungGroup(this.host, entity, this));
                    this._entity_groups.append(new BhSonderbetriebsausgabenGroup(this.host, entity, elster));
                    // Last of the business blocks: it only applies to a year the business ENDED in,
                    // so it sits below the ones every year needs rather than above them.
                    this._entity_groups.append(new BhBetriebsaufgabeGroup(this.host, entity, elster));
                } catch (err) {
                    this.banner(fmt(_('Could not read the ELSTER configuration: {error}'), { error: msg(err) }));
                }
            } else if (entity.elster) {
                // Tax module off, ELSTER section kept: categorisation still reads its rules, so only
                // that group stays — the filing groups would edit data no view uses (ADR 0001).
                this._entity_groups.append(new BhKlassifizierungGroup(this.host, entity, this));
            }

            // C) Privat entity: Person + the active year's Lohnsteuerbescheinigung / Vorsorge / Werbungskosten /
            //    Entlastungsbetrag (§24b).
            if (entity.hasEst) {
                try {
                    const est = loadEst(entity);
                    this._entity_groups.append(new BhPersonGroup(this.host, entity, est));
                    this._entity_groups.append(new BhLohnGroup(this.host, entity, est, year));
                    this._entity_groups.append(new BhVorsorgeGroup(this.host, entity, est, year));
                    this._entity_groups.append(new BhWerbungskostenGroup(this.host, entity, est, year));
                    this._entity_groups.append(new BhAbzuegeGroup(this.host, entity, est, year));
                    // Before §24b on purpose: that group's "Kind (Grundbetrag)" chooser reads this
                    // list, and a chooser above its own source reads as broken when both are empty.
                    this._entity_groups.append(new BhKinderGroup(this.host, entity, year, this));
                    this._entity_groups.append(new BhEntlastungGroup(this.host, entity, est, year));
                } catch (err) {
                    this.banner(
                        fmt(_('Could not read the ESt (income tax) configuration: {error}'), { error: msg(err) }),
                    );
                }
            }
        } finally {
            this.filling = false;
        }
    }

    // ── Shared save/banner plumbing ───────────────────────────────────────────────────────────────

    /**
     * Run a config write with the shared success/error contract: on success clear the banner, drop the
     * EÜR aggregate cache (est/elster writes only) so the tax views recompute, and toast; on any error
     * (ConfigError included) surface the message in the banner and keep running (never crash).
     *
     * The write may be a PROMISE — a write that goes through the command layer is async — so the
     * outcome (the banner, the toast) is reported when it settles, not when it is called. The
     * staleness guard stays synchronous: it reads the manifest revision BEFORE the write starts.
     */
    private saveWith(fn: () => unknown, opts: { clearCache?: boolean; reload?: boolean } = {}): void {
        if (this.filling) return;
        // STALENESS GUARD. These groups fill their widgets once and then write whole blocks back
        // from widget state on every edit (betrieb-ust.ts assembles all five required `betrieb`
        // keys). So a value changed meanwhile by the CLI or the resident MCP server — both write
        // the same manifest — would be silently reverted by the next unrelated edit here.
        // mutateManifest re-reading the file cannot catch that: the stale copy is in the widgets.
        const now = manifestRevision();
        if (this.revision !== null && now !== null && now !== this.revision) {
            this.banner(
                _(
                    'The configuration was changed from outside in the meantime (CLI, MCP or a second window). ' +
                        'The view is reloaded — please repeat the input.',
                ),
            );
            this.revision = now;
            if (this.entity) this.buildEntityGroups(this.entity, this.year);
            return;
        }
        // The write may settle later — report the outcome then, so a command-layer write shows its
        // banner/toast when it has actually happened.
        void Promise.resolve()
            .then(fn)
            .then(() => {
                this.revision = manifestRevision(); // our own write moved it — adopt the new state
                this._save_banner.set_revealed(false);
                if (opts.clearCache && this.entity) appSession().invalidate(this.entity.id);
                if (opts.reload && this.entity) this.buildEntityGroups(this.entity, this.year);
                showToast(_('Saved'));
            })
            .catch((err) => {
                this.banner(fmt(_('Could not save: {error}'), { error: msg(err) }));
            });
    }

    private banner(message: string): void {
        this._save_banner.set_title(message); // use-markup is off in the blueprint: markup() would show a literal &quot;
        this._save_banner.set_revealed(true);
    }

    /** Remove every child of a Gtk.Box (PreferencesGroups added programmatically each reload). */
    private clearBox(box: Gtk.Box): void {
        let child = box.get_first_child();
        while (child) {
            const next = child.get_next_sibling();
            box.remove(child);
            child = next;
        }
    }
}

function msg(err: unknown): string {
    return errorText(err);
}
