/**
 * Setup — the path from "installed" to "usable", and later from "one entity" to "two", without a
 * terminal.
 *
 * Launched from the application menu with no configuration, the app used to invent a pseudo-entity
 * called "Steuererklärung" (`window.ts` → `loadData`) and show every view against it. Nothing about
 * that entity exists in a manifest, so every single save failed: the Einstellungen banner said
 * "Kein Manifest … zum Speichern vorhanden", and the only real instruction — run `steuer config
 * migrate` — was a command in a terminal the user was specifically avoiding.
 *
 * The assistant has two modes over the same pages; which pages a mode shows is decided by
 * `entitySetupPages` in `core/actions/entity-setup.ts`, where it is tested without a display.
 *
 *   FIRST RUN — Willkommen (what happens next, and WHERE the files will land: a stranger installing a
 *   tax application deserves to be told where their tax data is going before it goes there) →
 *   Entität (name, kind, optional Steuernummer) → Belege → Fertig.
 *
 *   NEW ENTITY — the workspace exists, so where the files land is already known and saying it again
 *   is noise. It starts at the choice between private and business and then asks only what fits:
 *   Kleinunternehmer, USt-VA-Zeitraum and Steuernummer for a business; Steuernummer and
 *   Zusammenveranlagung for a household. Then the bank accounts, then Belege — preselected with the
 *   Paperless instance the other entities already use.
 *
 * There is deliberately no separate Finanzamt field: the schema has none, and the office is already
 * encoded in the Steuernummer's leading digits — a field for it would be a second truth.
 *
 * Every question can be answered with "Later", which writes nothing for it. Nothing at all is written
 * before the last page: a cancelled assistant leaves the disk exactly as it was, which matters
 * because half a configuration is worse than none — the app would then find a manifest, stop
 * offering setup, and leave the user inside a broken installation.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { getStoreDir } from '@steuererklaerung/store';
import {
    accountOwner,
    type EntitySetupDraft,
    type EntitySetupKind,
    type EntitySetupMode,
    type EntitySetupPage,
    newEntitySetupDraft,
    nextEntitySetupPage,
} from '../../../core/actions/entity-setup.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { isFirstRun } from '../../../core/actions/entities.ts';
import { transactionsSummary } from '../../../core/actions/transactions.ts';
import { getManifestPath, loadManifest, type Manifest } from '../../../core/config/index.ts';
import { countryOf, OTHER_COUNTRY, taxModuleOf } from '../../../core/countries/index.ts';
import { _, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import { onNarrow } from '../widgets/narrow.ts';
import { phoneSizeDialog } from '../widgets/responsive.ts';
import Template from './setup-assistant.blp';
import { markup } from './util.ts';

interface KindChoice {
    id: EntitySetupKind;
    label: string;
    hint: string;
}

/** In the order of the choices in setup-assistant.blp. */
function kinds(): KindChoice[] {
    return [
        { id: 'privat', label: _('Private'), hint: _('No business: wages, work expenses, household services') },
        {
            id: 'einzelunternehmen',
            label: _('Sole proprietorship'),
            hint: _('Trade or freelance work in your own name'),
        },
        { id: 'gbr', label: _('Partnership (GbR)'), hint: _('Several partners, separate assessment') },
    ];
}

// What the entries of the choices in setup-assistant.blp stand for, in their order. `undefined` is "Later":
// nothing is written for it.
const SMALL_BUSINESS = [undefined, false, true];
const CADENCE = [undefined, 'month', 'quarter', 'none'] as const;
const EXTENSION = [undefined, false, true];
const ASSESSMENT = [undefined, 'einzel', 'splitting'] as const;

const textOf = (row: Adw.EntryRow | Adw.PasswordEntryRow): string => (row.get_text() ?? '').trim();

export class BhSetupAssistant extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhSetupAssistant',
                Template,
                Properties: {
                    // The scrolled pages bind to it: a page that expands makes the sheet of a phone full height.
                    narrow: GObject.ParamSpec.boolean(
                        'narrow',
                        'Narrow',
                        'Whether the window below is phone-sized',
                        GObject.ParamFlags.READWRITE,
                        false,
                    ),
                },
                InternalChildren: [
                    'nav',
                    'config_row',
                    'store_row',
                    'entity_name',
                    'entity_kind',
                    'entity_tax_number',
                    'entity_error',
                    'kind_privat',
                    'kind_einzelunternehmen',
                    'kind_gbr',
                    'kind_name',
                    'kind_error',
                    'country_group',
                    'country',
                    'tax_features',
                    'small_business',
                    'cadence',
                    'extension',
                    'business_tax_number',
                    'assessment',
                    'private_tax_number',
                    'accounts_group',
                    'no_accounts',
                    'dms_group',
                    'dms_choice',
                    'paperless_group',
                    'paperless_url',
                    'paperless_token',
                    'summary',
                    'finish_error',
                    'finish_button',
                ],
            },
            this,
        );
    }

    declare narrow: boolean;

    declare private _nav: Adw.NavigationView;
    declare private _config_row: Adw.ActionRow;
    declare private _store_row: Adw.ActionRow;
    declare private _entity_name: Adw.EntryRow;
    declare private _entity_kind: Adw.ComboRow;
    declare private _entity_tax_number: Adw.EntryRow;
    declare private _entity_error: Adw.Banner;
    declare private _kind_privat: Gtk.CheckButton;
    declare private _kind_einzelunternehmen: Gtk.CheckButton;
    declare private _kind_gbr: Gtk.CheckButton;
    declare private _kind_name: Adw.EntryRow;
    declare private _kind_error: Adw.Banner;
    declare private _country_group: Adw.PreferencesGroup;
    declare private _country: Adw.ComboRow;
    declare private _tax_features: Adw.SwitchRow;
    declare private _small_business: Adw.ComboRow;
    declare private _cadence: Adw.ComboRow;
    declare private _extension: Adw.ComboRow;
    declare private _business_tax_number: Adw.EntryRow;
    declare private _assessment: Adw.ComboRow;
    declare private _private_tax_number: Adw.EntryRow;
    declare private _accounts_group: Adw.PreferencesGroup;
    declare private _no_accounts: Adw.ActionRow;
    declare private _dms_group: Adw.PreferencesGroup;
    declare private _dms_choice: Adw.ComboRow;
    declare private _paperless_group: Adw.PreferencesGroup;
    declare private _paperless_url: Adw.EntryRow;
    declare private _paperless_token: Adw.PasswordEntryRow;
    declare private _summary: Adw.PreferencesGroup;
    declare private _finish_error: Adw.Banner;
    declare private _finish_button: Gtk.Button;

    private readonly mode: EntitySetupMode;
    /** The workspace as it was when the assistant opened — read-only; null on the first run. */
    private readonly manifest: Manifest | null;
    private readonly draft: EntitySetupDraft;
    /** Set once setup succeeded, so the caller knows whether to reload rather than guessing. */
    private completed = false;
    private readonly onDone: () => void;
    private readonly accounts: Array<{ key: string; check: Gtk.CheckButton }> = [];
    private summaryRows: Adw.ActionRow[] = [];

    constructor(onDone: () => void, narrowSource: Gtk.Widget) {
        super();
        this.onDone = onDone;
        this.mode = isFirstRun() ? 'first-run' : 'new-entity';
        this.manifest = this.mode === 'new-entity' ? loadManifest() : null;
        this.draft = newEntitySetupDraft(this.manifest, this.mode === 'new-entity' ? 'privat' : 'einzelunternehmen');
        this.set_title(this.mode === 'first-run' ? _('Setup') : _('New entity'));
        phoneSizeDialog(this, 620, narrowSource);
        onNarrow(
            this,
            (narrow) => {
                this.narrow = narrow;
            },
            narrowSource,
        );

        this._country_group.set_title(markup(_('Country & taxes')));
        // The ACTUAL destination, not the XDG default: with STEUER_WORKSPACE or TRANSACTIONS_DATA_DIR set, or
        // a manifest already in the working directory, the write goes somewhere else entirely — and a promise
        // about the wrong path is worse than no promise.
        this._config_row.set_subtitle(markup(getManifestPath()));
        this._store_row.set_subtitle(markup(getStoreDir()));
        this._finish_button.set_label(this.mode === 'first-run' ? _('Finish setup') : _('Add entity'));
        this.addAccounts();

        const hookPage = this.fillHookPlaceholders();
        const first: EntitySetupPage = this.mode === 'first-run' ? 'welcome' : 'kind';
        this.fill(first);
        this._nav.replace_with_tags([first]);
        if (hookPage && hookPage !== 'welcome' && hookPage !== 'kind') this.openPage(hookPage);
    }

    /**
     * `STEUER_APP_SETUP_PAGE=<page>` opens the assistant on that page (`entity|dms|finish` on a first
     * run, `kind|business|private|accounts|dms|finish` for a new entity).
     *
     * Same shape as the other STEUER_APP_* hooks, and it exists for the same reason: a page that
     * cannot be screenshotted is a page nobody looks at. Fills the fields it skipped past with
     * placeholders, since the later pages assume the earlier ones ran.
     */
    private fillHookPlaceholders(): EntitySetupPage | undefined {
        const page = globalThis.process?.env?.STEUER_APP_SETUP_PAGE as EntitySetupPage | undefined;
        if (!page) return undefined;
        if (page === 'business') this.draft.kind = 'gbr';
        if (!this.draft.name) {
            this.draft.name = this.draft.kind === 'gbr' ? 'Muster & Partner GbR' : 'Erika Muster';
            this.draft.taxNumber = '11/222/33333';
        }
        return page;
    }

    /** True when the assistant actually wrote a configuration. */
    get didComplete(): boolean {
        return this.completed;
    }

    // ── From page to page ─────────────────────────────────────────────────────────────────────

    /** Push the page that follows `current` for this mode and the kind chosen so far. */
    private advance(current: EntitySetupPage): void {
        const next = nextEntitySetupPage(this.mode, this.draft.kind, current);
        if (next) this.openPage(next);
    }

    private openPage(page: EntitySetupPage): void {
        this.fill(page);
        this._nav.push_by_tag(page);
    }

    /** Put into a page what the draft holds: it may have been answered before, or on another page. */
    private fill(page: EntitySetupPage): void {
        const d = this.draft;
        switch (page) {
            case 'welcome':
                return;
            case 'entity':
                this._entity_name.set_text(d.name);
                this._entity_kind.set_selected(
                    Math.max(
                        0,
                        kinds().findIndex((k) => k.id === d.kind),
                    ),
                );
                this._onEntityKind();
                this._entity_tax_number.set_text(d.taxNumber);
                this._entity_error.set_revealed(false);
                return;
            case 'kind':
                this.kindButton(d.kind).set_active(true);
                this._kind_name.set_text(d.name);
                this._kind_error.set_revealed(false);
                this._country.set_selected(countryOf(d) === 'DE' ? 0 : 1);
                this._tax_features.set_active(taxModuleOf(d) === 'de');
                this._tax_features.set_sensitive(countryOf(d) === 'DE');
                return;
            case 'business':
                this._small_business.set_selected(Math.max(0, SMALL_BUSINESS.indexOf(d.kleinunternehmer)));
                this._cadence.set_selected(Math.max(0, CADENCE.indexOf(d.ustCadence)));
                this._extension.set_selected(Math.max(0, EXTENSION.indexOf(d.dauerfrist)));
                this._onSmallBusiness();
                this._business_tax_number.set_text(d.taxNumber);
                return;
            case 'private':
                this._assessment.set_selected(Math.max(0, ASSESSMENT.indexOf(d.veranlagung)));
                this._private_tax_number.set_text(d.taxNumber);
                return;
            case 'accounts':
                for (const { key, check } of this.accounts) check.set_active(d.accounts.includes(key));
                return;
            case 'dms':
                this.fillDms();
                return;
            case 'finish':
                this.fillSummary();
                this._finish_error.set_revealed(false);
        }
    }

    private _onWelcomeNext(): void {
        this.advance('welcome');
    }

    // ── First run · Entität ───────────────────────────────────────────────────────────────────

    private _onEntityKind(): void {
        this._entity_kind.set_subtitle(kinds()[this._entity_kind.get_selected()]?.hint ?? '');
    }

    private _onEntityNext(): void {
        this.draft.taxNumber = textOf(this._entity_tax_number);
        this.draft.kind = kinds()[this._entity_kind.get_selected()]?.id ?? this.draft.kind;
        if (this.takeName(this._entity_name, this._entity_error)) this.advance('entity');
    }

    // ── New entity · Art ──────────────────────────────────────────────────────────────────────

    private kindButton(kind: EntitySetupKind): Gtk.CheckButton {
        if (kind === 'privat') return this._kind_privat;
        return kind === 'gbr' ? this._kind_gbr : this._kind_einzelunternehmen;
    }

    private _onCountry(): void {
        const germany = this._country.get_selected() === 0;
        this._tax_features.set_active(germany);
        this._tax_features.set_sensitive(germany);
    }

    private _onKindNext(): void {
        this.draft.kind = kinds().find((k) => this.kindButton(k.id).get_active())?.id ?? this.draft.kind;
        const germany = this._country.get_selected() === 0;
        this.draft.country = germany ? 'DE' : OTHER_COUNTRY;
        this.draft.taxModule = germany && this._tax_features.get_active() ? 'de' : 'none';
        if (this.takeName(this._kind_name, this._kind_error)) this.advance('kind');
    }

    // ── New entity · Betrieb ──────────────────────────────────────────────────────────────────

    /** A small business files no VAT returns, so the period and the extension do not apply. */
    private _onSmallBusiness(): void {
        const applies = SMALL_BUSINESS[this._small_business.get_selected()] !== true;
        this._cadence.set_sensitive(applies);
        this._extension.set_sensitive(applies);
    }

    private _onBusinessNext(): void {
        const small = SMALL_BUSINESS[this._small_business.get_selected()];
        this.draft.kleinunternehmer = small;
        this.draft.ustCadence = small ? undefined : CADENCE[this._cadence.get_selected()];
        this.draft.dauerfrist = small ? undefined : EXTENSION[this._extension.get_selected()];
        this.draft.taxNumber = textOf(this._business_tax_number);
        this.advance('business');
    }

    private _onBusinessLater(): void {
        this.draft.kleinunternehmer = undefined;
        this.draft.ustCadence = undefined;
        this.draft.dauerfrist = undefined;
        this.draft.taxNumber = '';
        this.advance('business');
    }

    // ── New entity · Privat ───────────────────────────────────────────────────────────────────

    private _onPrivateNext(): void {
        this.draft.veranlagung = ASSESSMENT[this._assessment.get_selected()];
        this.draft.taxNumber = textOf(this._private_tax_number);
        this.advance('private');
    }

    private _onPrivateLater(): void {
        this.draft.veranlagung = undefined;
        this.draft.taxNumber = '';
        this.advance('private');
    }

    // ── New entity · Bankkonten ───────────────────────────────────────────────────────────────

    private addAccounts(): void {
        for (const key of this.storeAccountKeys()) {
            const check = new Gtk.CheckButton({ valign: Gtk.Align.CENTER });
            const owner = accountOwner(this.manifest, key);
            const row = new Adw.ActionRow({
                title: markup(key),
                subtitle: markup(owner ? fmt(_('Currently: {entity}'), { entity: owner.name }) : _('Not assigned')),
                activatableWidget: check,
            });
            row.add_prefix(check);
            this._accounts_group.add(row);
            this.accounts.push({ key, check });
        }
        this._no_accounts.set_visible(this.accounts.length === 0);
    }

    /** Every account the store knows. Empty — not an error — when there is no store yet. */
    private storeAccountKeys(): string[] {
        try {
            return transactionsSummary().accounts.map((a) => a.accountKey);
        } catch {
            return [];
        }
    }

    private _onAccountsNext(): void {
        this.draft.accounts = this.accounts.filter((a) => a.check.get_active()).map((a) => a.key);
        this.advance('accounts');
    }

    private _onAccountsLater(): void {
        this.draft.accounts = [];
        this.advance('accounts');
    }

    // ── Belege ────────────────────────────────────────────────────────────────────────────────

    private fillDms(): void {
        const shared = this.draft.dmsFrom !== undefined;
        this._dms_group.set_description(
            shared
                ? _('Same as your other entities. You can still choose differently.')
                : _(
                      'The built-in document management needs nothing else. Use Paperless-ngx if you ' +
                          'already keep your receipts there.',
                  ),
        );
        this._paperless_group.set_description(
            shared
                ? _('Leave the token empty to use the one your other entities use.')
                : _('URL and API token. The token is stored in the configuration file only you can read.'),
        );
        this._dms_choice.set_selected(this.draft.dms === 'paperless' ? 1 : 0);
        this._onDmsChoice();
        this._paperless_url.set_text(this.draft.paperlessUrl);
        this._paperless_token.set_text(this.draft.paperlessToken);
    }

    private _onDmsChoice(): void {
        this._paperless_group.set_visible(this._dms_choice.get_selected() === 1);
    }

    private _onDmsNext(): void {
        this.draft.dms = this._dms_choice.get_selected() === 1 ? 'paperless' : 'builtin';
        this.draft.paperlessUrl = textOf(this._paperless_url);
        this.draft.paperlessToken = textOf(this._paperless_token);
        this.advance('dms');
    }

    /** "Later" keeps the default: built-in, or the shared Paperless instance. */
    private _onDmsLater(): void {
        this.advance('dms');
    }

    // ── Fertig ────────────────────────────────────────────────────────────────────────────────

    private fillSummary(): void {
        for (const row of this.summaryRows) this._summary.remove(row);
        this.summaryRows = this.summaryLines().map(([title, value]) => {
            // Both halves are Pango markup — a Windows-style path or an `&` in a firm name would
            // otherwise render the row blank with no error anywhere.
            const row = new Adw.ActionRow({ title: markup(title), subtitle: markup(value) });
            row.add_css_class('property');
            this._summary.add(row);
            return row;
        });
    }

    private summaryLines(): Array<[string, string]> {
        const d = this.draft;
        const later = _('Later');
        const yesNo = (value: boolean | undefined) => (value === undefined ? later : value ? _('Yes') : _('No'));
        const lines: Array<[string, string]> = [
            [_('Name'), d.name],
            [_('Kind'), kinds().find((k) => k.id === d.kind)?.label ?? d.kind],
            [_('Tax number'), d.taxNumber || later],
        ];
        if (this.mode === 'new-entity' && d.kind !== 'privat') {
            const cadence = { month: _('Monthly'), quarter: _('Quarterly'), none: _('None, annual return only') };
            lines.push(
                [_('Small business'), yesNo(d.kleinunternehmer)],
                [_('VAT return period'), d.ustCadence ? cadence[d.ustCadence] : later],
                [_('Permanent deadline extension'), yesNo(d.dauerfrist)],
            );
        }
        if (this.mode === 'new-entity' && d.kind === 'privat') {
            const assessment = { einzel: _('Individual assessment'), splitting: _('Joint assessment (splitting)') };
            lines.push([_('Assessment'), d.veranlagung ? assessment[d.veranlagung] : later]);
        }
        if (this.mode === 'new-entity') {
            const country = countryOf(d) === 'DE' ? _('Germany') : _('Other (bookkeeping only)');
            const tax = taxModuleOf(d) === 'de' ? _('German tax features on') : _('German tax features off');
            lines.push(
                [_('Country'), `${country} · ${tax}`],
                [_('Bank accounts'), d.accounts.length ? d.accounts.join(', ') : later],
            );
        }
        lines.push([_('Receipts'), d.dms === 'paperless' ? 'Paperless-ngx' : _('Built-in document management')]);
        if (this.mode === 'first-run') lines.push([_('Configuration'), getManifestPath()]);
        return lines;
    }

    private _onFinish(): void {
        // One validated write: on failure nothing is on disk, so stay open and say why.
        void runAction('apply_entity_setup', { draft: this.draft }, { origin: 'desktop' }).then(
            () => {
                this.completed = true;
                this.close();
                this.onDone();
            },
            (err: unknown) => {
                this._finish_error.set_title(markup(fmt(_('Setup failed: {error}'), { error: errorText(err) })));
                this._finish_error.set_revealed(true);
            },
        );
    }

    // ── Small helpers ─────────────────────────────────────────────────────────────────────────

    /** Read the required name; show `error` and return false when it is empty. */
    private takeName(entry: Adw.EntryRow, error: Adw.Banner): boolean {
        this.draft.name = textOf(entry);
        if (!this.draft.name) {
            error.set_title(markup(_('Please enter a name.')));
            error.set_revealed(true);
            return false;
        }
        error.set_revealed(false);
        return true;
    }
}
