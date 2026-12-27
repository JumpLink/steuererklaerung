/**
 * <BhEricBereich> — ERiC, the library ELSTER takes returns with: whether it is there, where it lies, and the
 * certificate, the sender and the PIN that sending needs besides. Everything is kept per entity.
 */

import Adw from '@girs/adw-1';
import type Gio from '@girs/gio-2.0';
import GLib from '@girs/glib-2.0';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { ericSourceLabel, ericVersionLabel } from '../../../core/actions/elster/eric-warnings.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { mayRun } from '../../../core/config/abilities.ts';
import type { EricCard } from '../../../core/presenters/eric.ts';
import { logTiming } from '@steuererklaerung/shared';
import { clearElsterPin, keyringAvailable, lookupElsterPin, storeElsterPin } from '../data/elster-secret.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';
import { _, _n, fmt } from '../i18n.ts';
import { reads } from '../read/index.ts';
import { showToast } from '../toast.ts';
import Template from './eric-bereich.blp?template';
import { BhEricPinDialog } from './eric-pin-dialog.ts';
import './eric-warning-row.ts';
import type { BhEricWarningRow } from './eric-warning-row.ts';
import './status-pill.ts';
import type { BhStatusPill } from './status-pill.ts';
import { onGone, LoadToken, markup } from './util.ts';

/** Fill a field without offering to apply what was only filled in. */
function fillEntry(row: Adw.EntryRow, text: string | null | undefined): void {
    row.set_show_apply_button(false);
    row.set_text(text ?? '');
    row.set_show_apply_button(true);
}

/** The path a person chose, or null when they closed the chooser: that is nothing to report. */
function chosenPath(finish: () => Gio.File | null): string | null {
    try {
        return finish()?.get_path() ?? null;
    } catch {
        return null;
    }
}

/** Why ERiC cannot be used. */
function missingText(status: EricCard): string {
    const error = status.error ?? '';
    if (status.ffiMissing)
        return fmt(_('The native FFI module of this installation is missing, so ERiC cannot be loaded: {error}'), {
            error,
        });
    if (status.bindingBroken)
        return _(
            'The ERiC binding of this installation is broken. Rebuild it with "gjsify run -w @steuererklaerung/eric build:meson" or reinstall the app.',
        );
    if (error) return fmt(_('Library cannot be loaded: {error}'), { error });
    return [
        fmt(_('not found — expected at {path}'), { path: status.libPath }),
        status.missing.length ? fmt(_(' · missing: {names}'), { names: status.missing.join(', ') }) : '',
        fmt(_n(' · {n} plugin', ' · {n} plugins', status.pluginCount), { n: status.pluginCount }),
    ].join('');
}

/** What the status row says below its title, and the pill at its end. */
function statusWords(status: EricCard): { text: string; ok: boolean; pill: string } {
    if (status.available) {
        const version = ericVersionLabel(status.version) ?? _('ERiC version unknown');
        const text = [version, status.ericHome, ericSourceLabel(status.source)].join(' · ');
        return { text, ok: true, pill: _('available') };
    }
    if (status.nativePending) {
        const text = fmt(_('found at {path} — reading version'), { path: status.ericHome });
        return { text, ok: false, pill: _('checking') };
    }
    const pill = status.error ? _('Error') : _('not found');
    return {
        text: status.platformSupported ? missingText(status) : _('there is no ERiC for this architecture'),
        ok: false,
        pill,
    };
}

export class BhEricBereich extends Gtk.Box {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhEricBereich',
                Template,
                InternalChildren: [
                    'banner',
                    'group',
                    'status',
                    'status_pill',
                    'warning',
                    'logs',
                    'unsupported',
                    'home',
                    'reset_home',
                    'help',
                    'certificate',
                    'hersteller',
                    'hersteller_pill',
                    'lieferant',
                    'pin',
                    'pin_icon',
                    'pin_actions',
                    'set_pin',
                    'clear_pin',
                    'check',
                ],
            },
            this,
        );
    }

    declare private _banner: Adw.Banner;
    declare private _group: Adw.PreferencesGroup;
    declare private _status: Adw.ActionRow;
    declare private _status_pill: BhStatusPill;
    declare private _warning: BhEricWarningRow;
    declare private _logs: Adw.ActionRow;
    declare private _unsupported: Adw.ActionRow;
    declare private _home: Adw.EntryRow;
    declare private _reset_home: Gtk.Button;
    declare private _help: Adw.ActionRow;
    declare private _certificate: Adw.EntryRow;
    declare private _hersteller: Adw.EntryRow;
    declare private _hersteller_pill: BhStatusPill;
    declare private _lieferant: Adw.EntryRow;
    declare private _pin: Adw.ActionRow;
    declare private _pin_icon: Gtk.Image;
    declare private _pin_actions: Gtk.Box;
    declare private _set_pin: Gtk.Button;
    declare private _clear_pin: Gtk.Button;
    declare private _check: Adw.ButtonRow;

    private readonly token = new LoadToken();
    private entity: AppEntity | null = null;
    private bundledShown = true;
    /** The source that loads the native ERiC once the first picture is there. */
    private idleSource = 0;

    constructor() {
        super();
        this._hersteller_pill.say('success', _('bundled'));
        onGone(this, () => this.cancelIdle());
    }

    /**
     * Look for ERiC and fill the card. The look at the files shows at once; loading the native library may
     * take longer and waits until the page was drawn. `again` forgets what the last look found.
     */
    async load(entity: AppEntity | null, again = false): Promise<void> {
        this.entity = entity;
        const token = this.token.next();
        this.cancelIdle();
        this._banner.set_revealed(false);
        const filing = entity?.capabilities.electronicFiling ?? true;
        this._group.set_visible(filing);
        if (!filing) return;
        try {
            const start = performance.now();
            const probe = await reads.ericCard(entity?.id ?? null, 'files');
            logTiming('konten-view.ericFiles', performance.now() - start);
            if (token !== this.token.current) return;
            this.showStatus(probe);
            this.fillFields(probe);
            this.idleSource = GLib.idle_add(GLib.PRIORITY_LOW, () => {
                this.idleSource = 0;
                void this.loadNative(token, again);
                return GLib.SOURCE_REMOVE;
            });
        } catch (err: unknown) {
            this.statusFailed(err);
        }
    }

    private async loadNative(token: number, again: boolean): Promise<void> {
        try {
            const start = performance.now();
            const status = await reads.ericCard(this.entity?.id ?? null, again ? 'again' : 'library');
            logTiming('konten-view.ericLibrary', performance.now() - start);
            if (token === this.token.current) this.showStatus(status);
        } catch (err: unknown) {
            this.statusFailed(err);
        }
    }

    private cancelIdle(): void {
        if (this.idleSource) GLib.source_remove(this.idleSource);
        this.idleSource = 0;
    }

    private showStatus(status: EricCard): void {
        const { text, ok, pill } = statusWords(status);
        this._status.set_subtitle(text);
        this._status_pill.say(ok ? 'success' : 'error', pill);
        const [warning] = status.warnings;
        if (warning) this._warning.fill(warning, status.bundled);
        this._warning.set_visible(warning !== undefined);
        this._logs.set_subtitle(
            fmt(
                _(
                    'ERiC writes its log files locally to {path}. They stay on this computer and are passed on only in a support case and only with your explicit permission.',
                ),
                { path: status.logPath },
            ),
        );
        const supported = status.platformSupported;
        this._unsupported.set_visible(!supported);
        this._help.set_visible(supported && !status.available);
        for (const row of [this._hersteller, this._lieferant, this._check]) row.set_visible(supported);
        this._home.set_visible(supported && mayRun('save_eric_home'));
        for (const row of [this._certificate, this._pin]) row.set_visible(supported && mayRun('save_keystore_path'));
    }

    /** What is stored for the entity. Filling a field never writes. */
    private fillFields(card: EricCard): void {
        const { configuredHome, keystorePath, herstellerId, datenlieferant, herstellerIdBundled } = card;
        fillEntry(this._home, configuredHome);
        this._reset_home.set_sensitive(Boolean(configuredHome));
        fillEntry(this._certificate, keystorePath);
        // An official build carries a number: say so, never show it. An own one goes first.
        const bundled = !herstellerId && herstellerIdBundled;
        this._hersteller.set_title(
            bundled
                ? _('ELSTER Hersteller-ID (bundled with the app, enter your own to override)')
                : _('ELSTER Hersteller-ID (elster.de)'),
        );
        this.showBundled(bundled);
        fillEntry(this._hersteller, herstellerId);
        fillEntry(this._lieferant, datenlieferant);
        this.fillPin();
    }

    /** The pill is taken out, not hidden: an empty end of a row keeps its gap. */
    private showBundled(on: boolean): void {
        if (on === this.bundledShown) return;
        this.bundledShown = on;
        if (on) this._hersteller.add_suffix(this._hersteller_pill);
        else this._hersteller.remove(this._hersteller_pill);
    }

    private fillPin(): void {
        const keyring = keyringAvailable();
        const stored = keyring && this.entity !== null && lookupElsterPin(this.entity.id) != null;
        this._pin_actions.set_visible(keyring);
        this._set_pin.set_label(stored ? _('Change') : _('Store'));
        this._set_pin.set_sensitive(this.entity !== null);
        this._clear_pin.set_sensitive(stored);
        this._pin_icon.set_css_classes([stored ? 'success' : 'dim-label']);
        if (keyring) {
            this._pin.remove_css_class('dim-label');
            this._pin.set_subtitle(stored ? _('stored in the keyring') : _('no PIN stored'));
            this._pin_icon.set_from_icon_name(stored ? 'object-select-symbolic' : 'dialog-password-symbolic');
        } else {
            this._pin.add_css_class('dim-label');
            this._pin.set_subtitle(_('Keyring not available — the PIN is asked for when sending.'));
            this._pin_icon.set_from_icon_name('dialog-information-symbolic');
        }
    }

    private _onCheck(): void {
        void this.load(this.entity, true);
    }

    private _onHome(): void {
        void this.saveHome(this._home.get_text());
    }

    private _onResetHome(): void {
        void this.saveHome('');
    }

    /** Typing a long path from memory gives a typo and then a "not found" nobody can explain. */
    private _onChooseHome(): void {
        const chooser = new Gtk.FileDialog({ title: _('Choose ERiC folder') });
        chooser.select_folder(this.get_root() as Gtk.Window | null, null, (_source, res) => {
            const path = chosenPath(() => chooser.select_folder_finish(res));
            if (path) void this.saveHome(path);
        });
    }

    private _onCertificate(): void {
        void this.saveCertificate(this._certificate.get_text());
    }

    private _onChooseCertificate(): void {
        const chooser = new Gtk.FileDialog({ title: _('Choose ELSTER certificate') });
        chooser.open(this.get_root() as Gtk.Window | null, null, (_source, res) => {
            const path = chosenPath(() => chooser.open_finish(res));
            if (!path) return;
            fillEntry(this._certificate, path);
            void this.saveCertificate(path);
        });
    }

    private _onHersteller(): void {
        void this.saveSubmitter({ herstellerId: this._hersteller.get_text() }, 'Hersteller-ID');
    }

    private _onLieferant(): void {
        void this.saveSubmitter({ datenlieferant: this._lieferant.get_text() }, 'DatenLieferant');
    }

    private async _onSetPin(): Promise<void> {
        const entity = this.entity;
        if (!entity) return;
        const pin = await new BhEricPinDialog().ask(this);
        if (!pin) return;
        const stored = storeElsterPin(entity.id, pin);
        await this.load(this.entity);
        if (stored) showToast(_('Certificate PIN stored in the keyring'));
        else this.showError(_('Certificate PIN could not be saved.'));
    }

    private _onClearPin(): void {
        if (!this.entity) return;
        clearElsterPin(this.entity.id);
        showToast(_('Certificate PIN removed'));
        void this.load(this.entity);
    }

    private async saveHome(ericHome: string): Promise<void> {
        const failed = (error: string) => fmt(_('ERiC path could not be saved: {error}'), { error });
        if (!(await this.write('save_eric_home', { ericHome }, failed))) return;
        showToast(_('ERiC path saved'));
        await this.load(this.entity, true);
    }

    private async saveCertificate(keystorePath: string): Promise<void> {
        const failed = (error: string) => fmt(_('Certificate path could not be saved: {error}'), { error });
        if (await this.write('save_keystore_path', { keystorePath }, failed))
            showToast(keystorePath.trim() ? _('Certificate path saved') : _('Certificate path removed'));
    }

    private async saveSubmitter(ids: { herstellerId?: string; datenlieferant?: string }, label: string): Promise<void> {
        const failed = (error: string) => fmt(_('{label} could not be saved: {error}'), { label, error });
        if (!(await this.write('save_elster_submitter', ids, failed))) return;
        showToast(fmt(_('{label} saved'), { label }));
        // Whether the number of the app counts depends on what is stored.
        if (ids.herstellerId !== undefined) await this.load(this.entity);
    }

    /** Write for the entity of the card; what goes wrong stands above it. */
    private async write(action: string, input: object, failed: (error: string) => string): Promise<boolean> {
        try {
            if (!this.entity) throw new Error(_('No entity is selected.'));
            await runAction(action, { entityId: this.entity.id, ...input }, { origin: 'desktop' });
            return true;
        } catch (err) {
            this.showError(failed(errorText(err)));
            return false;
        }
    }

    private statusFailed(err: unknown): void {
        this.showError(fmt(_('ERiC status not available: {error}'), { error: errorText(err) }));
    }

    private showError(message: string): void {
        this._banner.set_title(markup(message));
        this._banner.set_revealed(true);
    }
}
