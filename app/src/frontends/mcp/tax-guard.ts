/**
 * Per-call refusal of German-tax-only tools for an entity whose tax module is off (ADR 0001).
 *
 * One server serves a mixed workspace — a German GbR next to a bookkeeping-only entity — so the
 * tools cannot be filtered at registration: `gewst_report` is right for one entity and wrong
 * for the other. Instead each tool whose catalog action declares `requiresCapability` checks the entity of THIS call (`entity`, else the same
 * default the tool itself falls back to) and answers with a clear error. Mixed tools (EÜR report,
 * classification, bookings, invoices, the filing register) declare no capability and keep working.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { refuseTaxRule, type TaxRule } from '../../core/countries/refuse.ts';
import { generatedCatalogAction } from './catalog-tools.ts';
import { mcpErrorFrom } from './types.ts';

/** The tax rule of a tool: the declaration on the catalog action it runs. `null` when it is not tax-only. */
export function taxRuleOf(tool: string): TaxRule | null {
    const action = generatedCatalogAction(tool);
    if (!action?.requiresCapability) return null;
    return { capability: action.requiresCapability, defaultKind: action.defaultEntityKind };
}

/**
 * Throw a TaxModuleOffError when the tool is tax-only and the call's entity has the module off. An
 * unknown id or an unreadable manifest is left to the tool, which reports it in its own words.
 *
 * The call's entity is `entity` or `entityId`, whichever the action's input names it.
 */
export function refuseTaxOnlyCall(tool: string, args: unknown): void {
    const rule = taxRuleOf(tool);
    if (!rule) return;
    refuseTaxRule(rule, args);
}

/** Wrap `server.registerTool` so every tax-only tool runs {@link refuseTaxOnlyCall} first. */
export function guardTaxOnlyTools(server: McpServer): void {
    const orig = server.registerTool.bind(server) as (...a: unknown[]) => unknown;
    server.registerTool = ((name: string, config: unknown, cb: (...a: unknown[]) => unknown) => {
        if (!taxRuleOf(name) || typeof cb !== 'function') return orig(name, config, cb);
        return orig(name, config, (...a: unknown[]) => {
            try {
                refuseTaxOnlyCall(name, a[0]);
            } catch (err) {
                return mcpErrorFrom(err);
            }
            return cb(...a);
        });
    }) as typeof server.registerTool;
}
