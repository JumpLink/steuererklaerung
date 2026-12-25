/** Choose a scanner in the network: the ones that answered, or an address. */

import Adw from '@girs/adw-1';
import Gtk from '@girs/gtk-4.0';

import { findScanners, scannerUrl, type FoundScanner } from '../../../core/clients/escl/index.ts';
import { getLogger } from '../../../core/lib/logger.ts';
import { _ } from '../i18n.ts';
import { GroupRows, markup } from './util.ts';

const log = getLogger('scanner');

/** `STEUER_APP_SCANNER=<address>` (dev/testing hook): this scanner answers, and nothing is asked in the network. */
function search(): Promise<FoundScanner[]> {
    const test = scannerUrl(process.env.STEUER_APP_SCANNER ?? '');
    return test ? Promise.resolve([{ name: 'Test', url: test }]) : findScanners();
}

export interface ScannerPageEvents {
    onScanner(url: string): void;
    onBack(): void;
}

export class ScanScannerPage {
    readonly widget: Gtk.Widget;
    private readonly group = new Adw.PreferencesGroup({
        title: _('Scanners in your network'),
        description: _('Works with scanners that support AirScan (eSCL). Put the paper in first.'),
    });
    private readonly rows = new GroupRows(this.group);
    private readonly address = new Adw.EntryRow({
        title: _('Address, for example 192.168.1.20'),
        showApplyButton: true,
    });

    constructor(private readonly events: ScannerPageEvents) {
        const again = new Gtk.Button({ iconName: 'view-refresh-symbolic', tooltipText: _('Search again') });
        again.set_valign(Gtk.Align.CENTER);
        again.add_css_class('flat');
        again.connect('clicked', () => void this.search());
        this.group.set_header_suffix(again);
        const other = new Adw.PreferencesGroup({ title: _('Not in the list?') });
        other.add(this.address);
        this.address.connect('changed', () => this.address.remove_css_class('error'));
        this.address.connect('apply', () => {
            const url = scannerUrl(this.address.get_text());
            if (url) events.onScanner(url);
            else this.address.add_css_class('error');
        });
        const back = new Gtk.Button({ label: _('Back'), halign: Gtk.Align.CENTER });
        back.connect('clicked', () => events.onBack());

        const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 18 });
        for (const part of [this.group, other, back]) box.append(part);
        const clamp = new Adw.Clamp({ child: box, marginTop: 18, marginBottom: 18, marginStart: 12, marginEnd: 12 });
        this.widget = new Gtk.ScrolledWindow({ hscrollbarPolicy: Gtk.PolicyType.NEVER, child: clamp });
    }

    async search(): Promise<void> {
        this.rows.clear();
        const searching = new Adw.ActionRow({ title: _('Searching …') });
        searching.add_prefix(new Adw.Spinner());
        this.rows.add(searching);
        const found = await search().catch((err: Error) => {
            log.warn(`the search for scanners failed: ${err.message}`);
            return [];
        });
        this.show(found);
    }

    private show(found: readonly FoundScanner[]): void {
        this.rows.clear();
        if (found.length === 0) this.rows.add(new Adw.ActionRow({ title: _('No scanner answered') }));
        for (const { name, url } of found) {
            const row = new Adw.ActionRow({
                title: markup(name),
                subtitle: markup(new URL(url).host),
                activatable: true,
            });
            row.add_suffix(new Gtk.Image({ iconName: 'go-next-symbolic' }));
            row.connect('activated', () => this.events.onScanner(url));
            this.rows.add(row);
        }
    }
}
