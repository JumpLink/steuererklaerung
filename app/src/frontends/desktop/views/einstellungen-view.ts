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

import { can, mayRun } from '../../../core/config/abilities.ts';
import { isManifestMissing } from '../../../core/lib/errors.ts';
import type { EntitySettings, MailboxSettings } from '../../../core/presenters/einstellungen.ts';
import { appSession } from '../data/session.ts';
import { saveSettings, type AppSettings, type ElsterConfig, type EstConfig } from '../data/settings.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { reads } from '../read/index.ts';
import type { SettingsData } from '../read/models.ts';
import { showToast } from '../toast.ts';
import { rehydrateError, type Reply } from '../worker/reply.ts';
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
import type { BhSicherungGroup } from './einstellungen/sicherung-group.ts';
import { BhSonderbetriebsausgabenGroup } from './einstellungen/sonderbetriebsausgaben-group.ts';
import { BhUstGroup } from './einstellungen/ust-group.ts';
import { BhVorsorgeGroup } from './einstellungen/vorsorge-group.ts';
import { BhVorsteuerOhneZahlungGroup } from './einstellungen/vorsteuer-ohne-zahlung-group.ts';
import { BhWerbungskostenGroup } from './einstellungen/werbungskosten-group.ts';
import { Formular } from './einstellungen/formular.ts';
import type { SettingsHost } from './einstellungen/settings-host.ts';
import './leer-hinweis.ts';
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
                    'not_set_up',
                    'general',
                    'backup',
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
    declare private _not_set_up: Gtk.Widget;
    declare private _general: BhAllgemeinGroup;
    declare private _backup: BhSicherungGroup;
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
    /** The manifest the groups were filled from — see the staleness guard in {@link save}. */
    private revision: string | null = null;
    /** Counts what was asked: the answer to an older question does not replace a newer one. */
    private asked = 0;
    private loading = false;
    /** The changes are stored one after the other: each has to see what the one before left. */
    private saving: Promise<void> = Promise.resolve();
    /** Counts the reloads after a change from outside: what was typed before one is not stored after it. */
    private outdated = 0;

    /** How the groups of the entity store a change. */
    private readonly host: SettingsHost = {
        isFilling: () => this.filling,
        banner: (message) => this.banner(message),
        saveWith: (write, opts) => this.saveWith(write, opts),
    };

    constructor(params?: Partial<Adw.Bin.ConstructorProps>) {
        super(params);
        // It copies into a folder of the computer the data is on.
        this._backup.set_visible(mayRun('patch_user_settings'));
        this._general.onAssistantChanged = (on) => this._assistant.showEnabled(on);
    }

    reload(entity: AppEntity, year: number): void {
        // Another entity's groups must not stay while the new ones are on their way: they would store.
        if (this.entity?.id !== entity.id || this.year !== year) this.clearBox(this._entity_groups);
        this.entity = entity;
        this.year = year;
        this.devicesChanged();
        void this.load().then(() => {
            applyScrollHook(this._scroller);
            applyScrollToHook(this._assistant, 'assistant');
        });
    }

    private async load(): Promise<void> {
        const { entity, year } = this;
        if (!entity) return;
        const mine = ++this.asked;
        this.loading = true;
        try {
            const page = await reads.settings(entity.id);
            if (mine !== this.asked) return;
            this._general.fill(page.general);
            this._backup.fill(page.backup);
            this.fillAppGroups(page);
            this.buildEntityGroups(entity, year, page);
        } catch (err) {
            if (mine === this.asked) this.banner(fmt(_('Settings not available: {error}'), { error: errorText(err) }));
        } finally {
            if (mine === this.asked) this.loading = false;
        }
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
        void this._devices.refresh();
    }

    // ── The settings of the app ───────────────────────────────────────────────────────────────────

    /** Once; without a manifest there are none yet, and the next reload tries again. */
    private fillAppGroups({ app, general }: SettingsData): void {
        if (this.settings) return;
        const error = app.ok ? null : rehydrateError(app.error);
        this._not_set_up.set_visible(isManifestMissing(error));
        if (!app.ok) {
            if (!isManifestMissing(error)) {
                this.banner(fmt(_('Settings not available: {error}'), { error: errorText(error) }));
            }
            return;
        }
        const settings = app.value;
        this.settings = settings;
        const form = new Formular({
            isFilling: () => false,
            banner: (message) => this.banner(message),
            saveWith: (change) => this.saveAppSettings(settings, change),
        });
        form.toggle(this._learning_mode, settings.lernmodus, (on) => (settings.lernmodus = on));
        this._sync.fill(form, settings);
        this._assistant.fill(form, settings, general.assistantEnabled);
        this._mcp.fill(form, settings);
        this._mcp_tools.fill(form, settings);
        this._app_groups.set_visible(mayRun('save_app_settings'));
    }

    private saveAppSettings(settings: AppSettings, change: () => unknown): void {
        change();
        this.inTurn(async () => {
            // They are in the same file as the entity: our own write is no change from outside.
            const current = (await reads.manifestRevision()) === this.revision;
            await saveSettings(settings);
            if (current) this.revision = await reads.manifestRevision();
            this._save_banner.set_revealed(false);
        });
    }

    // ── Per-entity config groups — rebuilt on every reload ────────────────────────────────────────

    private buildEntityGroups(entity: AppEntity, year: number, page: SettingsData): void {
        this.filling = true;
        try {
            this.clearBox(this._entity_groups);
            if (!page.entity.ok) {
                const error = rehydrateError(page.entity.error);
                // No manifest yet is the first-run state, already explained by the page itself.
                if (!isManifestMissing(error))
                    this.banner(fmt(_('Could not read connections: {error}'), { error: errorText(error) }));
                return;
            }
            const stored = page.entity.value;
            this.takeOver(entity, stored.config);
            this.addConnections(entity, stored, page.mailbox);
            if (entity.hasElster && entity.elster) this.addBusiness(entity, entity.elster, stored);
            // Tax module off, ELSTER section kept: categorisation still reads its rules, so only that group
            // stays — the filing groups would edit data no view uses (ADR 0001).
            else if (entity.elster) this.addRules(entity, stored);
            if (entity.hasEst && entity.est) this.addPrivate(entity, entity.est, year);
        } finally {
            this.filling = false;
        }
    }

    /** Every entity: country and tax switch first (it decides which groups follow), then its back-ends. */
    private addConnections(entity: AppEntity, stored: EntitySettings, mailbox: Reply<MailboxSettings> | null): void {
        const { host } = this;
        const { dms, invoicing } = stored;
        this.addGroups(new BhLandSteuerGroup(host, entity), new BhDmsGroup(host, entity, dms));
        if (!mailbox) this.addGroups(new BhBelegeMailPaperlessGroup());
        else if (mailbox.ok) this.addGroups(new BhBelegeMailGroup(host, entity, mailbox.value));
        else {
            const error = errorText(rehydrateError(mailbox.error));
            this.banner(fmt(_('Could not read connections: {error}'), { error }));
        }
        this.addGroups(new BhRechnungsstellungGroup(host, entity, invoicing));
        if (entity.kind === 'privat') return;
        if (can('credentials')) this.addGroups(new BhMailVersandGroup(host, entity, invoicing.mail));
        this.addGroups(new BhMailVorlagenGroup(host, entity, this, invoicing));
    }

    private addBusiness(entity: AppEntity, elster: ElsterConfig, stored: EntitySettings): void {
        const { host } = this;
        this.addGroups(
            new BhBetriebGroup(host, entity, elster),
            new BhUstGroup(host, entity, elster),
            new BhGewerbeGroup(host, entity, elster),
            new BhAnlagenGroup(host, entity, elster),
            new BhPrivatanteileGroup(host, entity, elster),
            new BhVorsteuerOhneZahlungGroup(host, entity, elster),
        );
        this.addRules(entity, stored);
        this.addGroups(
            new BhSonderbetriebsausgabenGroup(host, entity, elster),
            // Last: it only applies to a year the business ENDED in, so it sits below what every year needs.
            new BhBetriebsaufgabeGroup(host, entity, elster),
        );
    }

    /** The counterparty knowledge that classifies a booking with no receipt. */
    private addRules(entity: AppEntity, { rules, documentRules }: EntitySettings): void {
        this.addGroups(new BhKlassifizierungGroup(this.host, entity, this, rules, documentRules));
    }

    private addPrivate(entity: AppEntity, est: EstConfig, year: number): void {
        const { host } = this;
        this.addGroups(
            new BhPersonGroup(host, entity, est),
            new BhLohnGroup(host, entity, est, year),
            new BhVorsorgeGroup(host, entity, est, year),
            new BhWerbungskostenGroup(host, entity, est, year),
            new BhAbzuegeGroup(host, entity, est, year),
            // Before §24b on purpose: that group's "Kind (Grundbetrag)" chooser reads this list, and a
            // chooser above its own source reads as broken when both are empty.
            new BhKinderGroup(host, entity, year, this, est.kinder),
            new BhEntlastungGroup(host, entity, est, year),
        );
    }

    private addGroups(...groups: Gtk.Widget[]): void {
        for (const group of groups) this._entity_groups.append(group);
    }

    /** The other pages compute from the entity the window keeps, so it gets what is stored now. */
    private takeOver(entity: AppEntity, { revision, elster, est }: EntitySettings['config']): void {
        this.revision = revision;
        entity.elster = elster;
        entity.est = est;
    }

    // ── Shared save/banner plumbing ───────────────────────────────────────────────────────────────

    /**
     * Run a config write with the shared success/error contract: on success clear the banner, drop the
     * EÜR aggregate cache (est/elster writes only) so the tax views recompute, and toast; on any error
     * (ConfigError included) surface the message in the banner and keep running (never crash).
     */
    private saveWith(fn: () => unknown, opts: { clearCache?: boolean; reload?: boolean } = {}): void {
        const { entity, outdated } = this;
        if (this.filling || !entity) return;
        this.inTurn(async () => {
            if (outdated === this.outdated) await this.save(entity, fn, opts);
        });
    }

    private async save(
        entity: AppEntity,
        fn: () => unknown,
        opts: { clearCache?: boolean; reload?: boolean },
    ): Promise<void> {
        // STALENESS GUARD. These groups fill their widgets once and then write whole blocks back
        // from widget state on every edit (BhBetriebGroup assembles all five required `betrieb`
        // keys). So a value changed meanwhile by the CLI or the resident MCP server — both write
        // the same manifest — would be silently reverted by the next unrelated edit here.
        // mutateManifest re-reading the file cannot catch that: the stale copy is in the widgets.
        const now = await reads.manifestRevision();
        if (this.revision !== null && now !== null && now !== this.revision) {
            this.outdated += 1;
            await this.load();
            this.banner(
                _(
                    'The configuration was changed from outside in the meantime (CLI, MCP or a second window). ' +
                        'The view is reloaded — please repeat the input.',
                ),
            );
            return;
        }
        await fn();
        // Our own write moved the file: adopt the new state.
        this.takeOver(entity, await reads.storedEntityConfig(entity.id));
        this._save_banner.set_revealed(false);
        if (opts.clearCache) appSession().invalidate(entity.id);
        // An answer that was on its way when this was stored would show the old values.
        if ((opts.reload || this.loading) && entity === this.entity) await this.load();
        showToast(_('Saved'));
    }

    private inTurn(store: () => Promise<void>): void {
        this.saving = this.saving.then(store).catch((err: unknown) => {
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
