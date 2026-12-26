/**
 * <BhEinstellungenView> — the settings: what belongs to the person, to the entity that is open, and to the app.
 *
 * The view decides which groups an entity has and how a change is stored ({@link SettingsHost}); each group is
 * a module under ./einstellungen/. The groups of the entity are built anew for every entity and year. A
 * failed write shows in the banner, a successful one toasts.
 */

import Adw from '@girs/adw-1';
import GLib from '@girs/glib-2.0';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { can } from '../../../core/config/abilities.ts';
import { isManifestMissing } from '../../../core/lib/errors.ts';
import { appSession } from '../data/session.ts';
import {
    loadDms,
    loadElster,
    loadEst,
    loadSettings,
    manifestRevision,
    saveSettings,
    type AppSettings,
} from '../data/settings.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { showToast } from '../toast.ts';
import Template from './einstellungen-view.blp?template';
import './einstellungen/abgleich-group.ts';
import type { BhAbgleichGroup } from './einstellungen/abgleich-group.ts';
import { BhAbzuegeGroup } from './einstellungen/abzuege-group.ts';
import './einstellungen/allgemein-group.ts';
import type { BhAllgemeinGroup } from './einstellungen/allgemein-group.ts';
import { BhAnlagenGroup } from './einstellungen/anlagen-group.ts';
import './einstellungen/assistent-group.ts';
import type { BhAssistentGroup } from './einstellungen/assistent-group.ts';
import { BhBelegeMailGroup } from './einstellungen/belege-mail-group.ts';
import { BhBelegeMailPaperlessGroup } from './einstellungen/belege-mail-paperless-group.ts';
import { BhBetriebGroup } from './einstellungen/betrieb-group.ts';
import { BhBetriebsaufgabeGroup } from './einstellungen/betriebsaufgabe-group.ts';
import { BhDmsGroup } from './einstellungen/dms-group.ts';
import { BhEntlastungGroup } from './einstellungen/entlastung-group.ts';
import './einstellungen/geraete-group.ts';
import type { BhGeraeteGroup } from './einstellungen/geraete-group.ts';
import { BhGewerbeGroup } from './einstellungen/gewerbe-group.ts';
import { BhKinderGroup } from './einstellungen/kinder-group.ts';
import { BhKlassifizierungGroup } from './einstellungen/klassifizierung-group.ts';
import { BhLandSteuerGroup } from './einstellungen/land-steuer-group.ts';
import { BhLohnGroup } from './einstellungen/lohn-group.ts';
import { BhMailVersandGroup } from './einstellungen/mail-versand-group.ts';
import { BhMailVorlagenGroup } from './einstellungen/mail-vorlagen-group.ts';
import './einstellungen/mcp-group.ts';
import type { BhMcpGroup } from './einstellungen/mcp-group.ts';
import './einstellungen/mcp-werkzeuge-group.ts';
import type { BhMcpWerkzeugeGroup } from './einstellungen/mcp-werkzeuge-group.ts';
import { BhPersonGroup } from './einstellungen/person-group.ts';
import { BhPrivatanteileGroup } from './einstellungen/privatanteile-group.ts';
import { BhRechnungsstellungGroup } from './einstellungen/rechnungsstellung-group.ts';
import './einstellungen/sicherung-group.ts';
import { BhSonderbetriebsausgabenGroup } from './einstellungen/sonderbetriebsausgaben-group.ts';
import { BhUstGroup } from './einstellungen/ust-group.ts';
import { BhVorsorgeGroup } from './einstellungen/vorsorge-group.ts';
import { BhVorsteuerOhneZahlungGroup } from './einstellungen/vorsteuer-ohne-zahlung-group.ts';
import { BhWerbungskostenGroup } from './einstellungen/werbungskosten-group.ts';
import { Formular } from './einstellungen/formular.ts';
import type { SettingsHost } from './einstellungen/settings-host.ts';
import { applyScrollHook, applyScrollToHook } from './util.ts';

export class BhEinstellungenView extends Adw.Bin {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhEinstellungenView',
                Template,
                InternalChildren: [
                    'scroller',
                    'save_banner',
                    'general',
                    'devices',
                    'entity_groups',
                    'app_groups',
                    'learning_mode',
                    'sync',
                    'assistant',
                    'mcp',
                    'mcp_tools',
                ],
            },
            this,
        );
    }

    declare private _scroller: Gtk.ScrolledWindow;
    declare private _save_banner: Adw.Banner;
    declare private _general: BhAllgemeinGroup;
    declare private _devices: BhGeraeteGroup;
    declare private _entity_groups: Gtk.Box;
    declare private _app_groups: Gtk.Box;
    declare private _learning_mode: Adw.SwitchRow;
    declare private _sync: BhAbgleichGroup;
    declare private _assistant: BhAssistentGroup;
    declare private _mcp: BhMcpGroup;
    declare private _mcp_tools: BhMcpWerkzeugeGroup;

    /** The settings of the app, once they could be read. */
    private settings: AppSettings | null = null;
    private entity: AppEntity | null = null;
    private year = new Date().getFullYear();
    /** True while the groups of the entity are filled: that must not store anything. */
    private filling = false;
    /** The manifest the groups were filled from — see the staleness guard in {@link saveWith}. */
    private revision: string | null = null;

    /** How the groups of the entity store a change. */
    private readonly host: SettingsHost = {
        isFilling: () => this.filling,
        banner: (message) => this.banner(message),
        saveWith: (write, opts) => this.saveWith(write, opts),
    };

    constructor(params?: Partial<Adw.Bin.ConstructorProps>) {
        super(params);
        this._general.onAssistantChanged = () => this._assistant.refresh();
    }

    reload(entity: AppEntity, year: number): void {
        this.entity = entity;
        this.year = year;
        this.devicesChanged();
        this.fillAppGroups();
        this.buildEntityGroups(entity, year);
        applyScrollHook(this._scroller);
        applyScrollToHook(this._assistant, 'assistant');
    }

    showDevices(): void {
        // After the page is laid out: before that every group is at the top.
        GLib.idle_add(GLib.PRIORITY_LOW, () => {
            const viewport = this._scroller.get_child();
            if (viewport instanceof Gtk.Viewport) viewport.scroll_to(this._devices, null);
            return GLib.SOURCE_REMOVE;
        });
    }

    devicesChanged(): void {
        this._devices.set_visible(can('pairing'));
        this._devices.refresh();
    }

    // ── The settings of the app ───────────────────────────────────────────────────────────────────

    /** Once; without a manifest there are none yet, and the next reload tries again. */
    private fillAppGroups(): void {
        if (this.settings) return;
        let settings: AppSettings;
        try {
            settings = loadSettings();
        } catch (err) {
            this.banner(fmt(_('Settings not available: {error}'), { error: errorText(err) }));
            return;
        }
        this.settings = settings;
        const form = new Formular({
            isFilling: () => false,
            banner: (message) => this.banner(message),
            saveWith: (change) => void this.saveAppSettings(settings, change),
        });
        form.toggle(this._learning_mode, settings.lernmodus, (on) => (settings.lernmodus = on));
        this._sync.fill(form, settings);
        this._assistant.fill(form, settings);
        this._mcp.fill(form, settings);
        this._mcp_tools.fill(form, settings);
        this._app_groups.set_visible(true);
    }

    private async saveAppSettings(settings: AppSettings, change: () => unknown): Promise<void> {
        change();
        const current = manifestRevision() === this.revision;
        try {
            await saveSettings(settings);
            // They are in the same file as the entity: our own write is no change from outside.
            if (current) this.revision = manifestRevision();
            this._save_banner.set_revealed(false);
        } catch (err) {
            this.banner(fmt(_('Could not save: {error}'), { error: errorText(err) }));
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
                const paperless = loadDms(entity).type === 'paperless';
                this._entity_groups.append(new BhLandSteuerGroup(this.host, entity));
                this._entity_groups.append(new BhDmsGroup(this.host, entity));
                this._entity_groups.append(
                    paperless ? new BhBelegeMailPaperlessGroup() : new BhBelegeMailGroup(this.host, entity),
                );
                this._entity_groups.append(new BhRechnungsstellungGroup(this.host, entity));
                if (entity.kind !== 'privat') {
                    this._entity_groups.append(new BhMailVersandGroup(this.host, entity));
                    this._entity_groups.append(new BhMailVorlagenGroup(this.host, entity, this));
                }
            } catch (err) {
                // No manifest yet is the first-run state, already explained by the page itself.
                if (!isManifestMissing(err)) {
                    this.banner(fmt(_('Could not read connections: {error}'), { error: errorText(err) }));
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
                    this.banner(fmt(_('Could not read the ELSTER configuration: {error}'), { error: errorText(err) }));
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
                        fmt(_('Could not read the ESt (income tax) configuration: {error}'), { error: errorText(err) }),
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
        // from widget state on every edit (BhBetriebGroup assembles all five required `betrieb`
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
                this.banner(fmt(_('Could not save: {error}'), { error: errorText(err) }));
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
