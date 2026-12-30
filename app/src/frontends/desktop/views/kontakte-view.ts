/**
 * <BhKontakteView> — the customers and suppliers: how many, a filter, and one row per contact.
 *
 * A row opens the form. "Import" brings customers from Qonto and correspondents from Paperless and links
 * them. The amounts still open come from the invoicing service, so they are read after the list is there.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';
import { contactDisplayName } from '@steuererklaerung/store/model';

import { type Contact, type ImportContactsResult, importContacts, removeContact } from '../data/contacts.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';
import { reads } from '../read/index.ts';
import { _, fmt } from '../i18n.ts';
import { showToast } from '../toast.ts';
import type { ViewAction } from '../view.ts';
import '../widgets/filter-chips.ts';
import type { BhFilterChips, FilterChip } from '../widgets/filter-chips.ts';
import { hideOnPhone } from '../widgets/responsive.ts';
import { confirmDialog, errorDialog } from './dialogs.ts';
import { type BhErklaerungRow, foldOnPhone } from './erklaerung-row.ts';
import { BhKontaktFormDialog } from './kontakt-form-dialog.ts';
import { BhKontaktRow, SYSTEM_LABEL } from './kontakt-row.ts';
import Template from './kontakte-view.blp?template';
import './leer-hinweis.ts';
import type { BhLeerHinweis } from './leer-hinweis.ts';
import { GroupRows, LoadToken, loadIntoStack } from './util.ts';

type ContactFilter = 'all' | 'customer' | 'supplier';
const FILTERS: FilterChip<ContactFilter>[] = [
    { key: 'all', label: _('All') },
    { key: 'customer', label: _('Customers') },
    { key: 'supplier', label: _('Suppliers') },
];

export class BhKontakteView extends Adw.Bin {
    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _summary_group: Adw.PreferencesGroup;
    declare private _explanation: BhErklaerungRow;
    declare private _count: Adw.ActionRow;
    declare private _filters: BhFilterChips;
    declare private _list_group: Adw.PreferencesGroup;
    declare private _actions: Gtk.Box;
    declare private _import_button: Gtk.Button;
    declare private _import_label: Gtk.Label;
    declare private _nothing_yet: BhLeerHinweis;
    declare private _nothing_found: BhLeerHinweis;

    static {
        GObject.registerClass(
            {
                GTypeName: 'BhKontakteView',
                Template,
                InternalChildren: [
                    'stack',
                    'error_page',
                    'summary_group',
                    'explanation',
                    'count',
                    'filters',
                    'list_group',
                    'actions',
                    'import_button',
                    'import_label',
                    'nothing_yet',
                    'nothing_found',
                ],
            },
            this,
        );
    }

    private readonly token = new LoadToken();
    private readonly list: GroupRows;
    /** The rows built so far, by contact. */
    private readonly rowOf = new Map<string, BhKontaktRow>();
    private entity: AppEntity | null = null;
    /** Full loaded set (the list is re-rendered from this on a filter change). */
    private contacts: Contact[] = [];
    private filter: ContactFilter = 'all';
    /** contactId → Σ open receivables, filled in the background after the list renders. */
    private openByContact = new Map<string, number>();
    /** Guards a slow receivables fetch against an entity switch (mirrors LoadToken). */
    private receivablesToken = 0;

    constructor() {
        super();
        this.list = new GroupRows(this._list_group);
        this._filters.fill(FILTERS, this.filter, (filter) => {
            this.filter = filter;
            this.renderList();
        });
        foldOnPhone(this._summary_group, this._explanation);
        hideOnPhone(this._actions);
    }

    reload(entity: AppEntity, _year: number): void {
        this.entity = entity;
        this.openByContact = new Map();
        this.load(entity);
    }

    /** (Re)load the contact list for `entity` into the stack. Shared by reload + post-write refresh. */
    private load(entity: AppEntity): void {
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('Contacts could not be loaded'),
            load: () => reads.contacts(entity.id),
            fill: (contacts) => this.fill(contacts),
        });
    }

    /** Re-read + re-render after a write (save/delete/import). No-op before the first load. */
    private refresh(): void {
        if (this.entity) this.load(this.entity);
    }

    private fill(contacts: Contact[]): void {
        this.contacts = [...contacts].sort((a, b) => contactDisplayName(a).localeCompare(contactDisplayName(b), 'de'));
        this.fillSummary(this.contacts);
        this.renderList();
        void this.fetchReceivables();
        if (process.env.STEUER_APP_DEBUG) console.error(`[app] Kontakte ok: ${contacts.length} gesamt`);
    }

    /** Show the contacts the filter lets through. */
    private renderList(): void {
        const { contacts, filter } = this;
        const shown = contacts.filter((c) =>
            filter === 'customer' ? c.isCustomer : filter === 'supplier' ? c.isSupplier : true,
        );
        this.rowOf.clear();
        this.list.fillFrom(shown, (c) => {
            const row = new BhKontaktRow(c, this.openByContact.get(c.id) ?? 0, {
                edit: () => this.openForm(c),
                remove: () => void this.askDelete(c),
            });
            this.rowOf.set(c.id, row);
            return row;
        });
        // No contact at all is another matter than a filter that hides them.
        this._nothing_yet.set_visible(contacts.length === 0);
        this._nothing_found.set_visible(contacts.length > 0 && shown.length === 0);
    }

    /**
     * Load the open-receivables totals in the background (outbound to the invoicing back-end) and,
     * once in, let the matched rows grow a "N € offen" badge. Guarded against an entity
     * switch so a slow fetch can't decorate the wrong entity's list.
     */
    private async fetchReceivables(): Promise<void> {
        if (!this.entity) return;
        // Only worth the outbound fetch when there's a customer to owe us anything.
        if (!this.contacts.some((c) => c.isCustomer)) return;
        const entity = this.entity;
        const token = ++this.receivablesToken;
        const open = await reads.openReceivables(entity.id).catch(() => new Map<string, number>());
        if (token !== this.receivablesToken || open.size === 0) return;
        this.openByContact = open;
        // Rows still to be built take their amount from the map.
        for (const [id, row] of this.rowOf) row.showOpen(open.get(id) ?? 0);
    }

    private fillSummary(contacts: Contact[]): void {
        this._count.set_title(fmt(_('{n} in total'), { n: contacts.length }));
        this._count.set_subtitle(
            fmt(_('{customers} customers · {suppliers} suppliers'), {
                customers: contacts.filter((c) => c.isCustomer).length,
                suppliers: contacts.filter((c) => c.isSupplier).length,
            }),
        );
    }

    /** What the content header offers on a phone, where the buttons beside the title are hidden. */
    headerActions(): ViewAction[] {
        return [
            { label: _('Add a contact'), primary: true, run: () => this.openForm(null) },
            { label: _('Import'), iconName: 'document-save-symbolic', run: () => void this.runImport() },
        ];
    }

    private _onAdd(): void {
        this.openForm(null);
    }

    private _onImport(): void {
        void this.runImport();
    }

    /** Open the create/edit form; refresh the list on save. */
    private openForm(c: Contact | null): void {
        if (!this.entity) return;
        const dialog = new BhKontaktFormDialog();
        dialog.openOver(this, this.entity, c, () => this.refresh());
    }

    /** Confirm + delete one contact (its Qonto/Paperless links go only locally). */
    private async askDelete(c: Contact): Promise<void> {
        if (!this.entity) return;
        const ok = await confirmDialog(this, {
            heading: _('Delete contact'),
            body: fmt(_('Really delete “{name}”? The links to Qonto/Paperless are lost locally only.'), {
                name: contactDisplayName(c),
            }),
            confirmLabel: _('Delete'),
            destructive: true,
        });
        if (!ok) return;
        try {
            await removeContact(this.entity.id, c.id);
            showToast(_('Contact deleted'));
            this.refresh();
        } catch (err) {
            await errorDialog(this, _('Deleting failed'), errorText(err));
        }
    }

    /** Pull + link contacts from the connected back-ends; toast the per-source result, then reload. */
    private async runImport(): Promise<void> {
        if (!this.entity) return;
        this._import_button.set_sensitive(false);
        this._import_label.set_label(_('Importing …'));
        try {
            showToast(this.importSummary(await importContacts(this.entity.id)), 5);
            this.refresh();
        } catch (err) {
            showToast(fmt(_('Import failed: {error}'), { error: errorText(err) }), 5);
        } finally {
            this._import_button.set_sensitive(true);
            this._import_label.set_label(_('Import'));
        }
    }

    private importSummary(res: ImportContactsResult): string {
        if (!res.sources.length) return _('No connected services — nothing to import.');
        return res.sources
            .map((s) => {
                const label = SYSTEM_LABEL[s.source] ?? s.source;
                if (s.error) return fmt(_('{source}: error'), { source: label });
                return fmt(_('{source}: {imported} new · {linked} linked · {matched} known'), {
                    source: label,
                    imported: s.imported,
                    linked: s.linked,
                    matched: s.matched,
                });
            })
            .join('  ·  ');
    }
}
