/** <BhScanScannerPage> — choose a scanner in the network: the ones that answered, or an address. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { findScanners, scannerUrl, type FoundScanner } from '../../../core/clients/escl/index.ts';
import { getLogger } from '../../../core/lib/logger.ts';
import { BhNextRow } from './next-row.ts';
import Template from './scan-scanner-page.blp?template';
import { GroupRows } from './util.ts';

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

export class BhScanScannerPage extends Adw.Bin {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhScanScannerPage',
                Template,
                InternalChildren: ['scanners', 'searching', 'nothing', 'address'],
            },
            this,
        );
    }

    declare private _scanners: Adw.PreferencesGroup;
    declare private _searching: Adw.ActionRow;
    declare private _nothing: Adw.ActionRow;
    declare private _address: Adw.EntryRow;

    events: ScannerPageEvents | null = null;

    private readonly found: GroupRows;

    constructor() {
        super();
        this.found = new GroupRows(this._scanners);
    }

    async search(): Promise<void> {
        this.found.clear();
        this._nothing.set_visible(false);
        this._searching.set_visible(true);
        const found = await search().catch((err: Error) => {
            log.warn(`the search for scanners failed: ${err.message}`);
            return [];
        });
        this._searching.set_visible(false);
        this._nothing.set_visible(found.length === 0);
        this.found.fill(found.map((scanner) => this.scannerRow(scanner)));
    }

    private scannerRow({ name, url }: FoundScanner): BhNextRow {
        const row = new BhNextRow().fill(name, new URL(url).host);
        row.connect('activated', () => this.events?.onScanner(url));
        return row;
    }

    private _onSearchAgain(): void {
        void this.search();
    }

    private _onAddressEdited(): void {
        this._address.remove_css_class('error');
    }

    private _onAddress(): void {
        const url = scannerUrl(this._address.get_text() ?? '');
        if (url) this.events?.onScanner(url);
        else this._address.add_css_class('error');
    }

    private _onBack(): void {
        this.events?.onBack();
    }
}
