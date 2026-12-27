/** <BhMcpWerkzeugeGroup> — Einstellungen: the tools an assistant from outside gets to see, one switch per domain. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { MCP_GROUPS, type AppSettings, type McpGroup } from '../../data/settings.ts';
import { _, _p } from '../../i18n.ts';
import { markup } from '../util.ts';
import type { Formular } from './formular.ts';
import Template from './mcp-werkzeuge-group.blp?template';

/** A group holds the tools of a DOMAIN, so the label names the domain and not the file. */
const LABEL: Record<McpGroup, string> = {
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

export class BhMcpWerkzeugeGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass({ GTypeName: 'BhMcpWerkzeugeGroup', Template }, this);
    }

    fill(form: Formular, settings: AppSettings): void {
        for (const group of MCP_GROUPS) {
            const row = new Adw.SwitchRow({ title: markup(LABEL[group]) });
            form.toggle(row, settings.mcp.groups[group], (on) => (settings.mcp.groups[group] = on));
            this.add(row);
        }
    }
}
