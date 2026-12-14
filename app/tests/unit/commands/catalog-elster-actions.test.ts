/**
 * The ELSTER actions that were hand-written MCP tools (issue #304, step 2c, PR 6). Deleting the
 * tools must lose no guard: every write keeps the effects and the annotations its tool had, the
 * reads stay reads, the capability stays on the action, and nothing here reaches ELSTER.
 */
import { describe, expect, it } from '@gjsify/unit';
import { globalRegistry } from 'zod';

import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import { catalogToolTier } from '../../../src/core/actions/assistant/write-tiers.ts';
import { registerCatalogToolTiersForAllGroups } from '../../../src/frontends/mcp/catalog-registry.ts';

export default async () => {
    await describe('the ELSTER actions', async () => {
        await it('registers the tiers of the generated tools, so the facts are the real ones', async () => {
            // The tier is DERIVED from the catalog: the MCP layer hands the facts over, the core
            // decides. Registering them here is what the server does at startup.
            registerCatalogToolTiersForAllGroups();
            expect(catalogToolTier('mark_hint_done')).toBe('autonomous');
        });

        await it('keeps the effects and annotations of every write the tools had', async () => {
            // The tools' annotations, verbatim: every one of them was `destructiveHint: false` and
            // `idempotentHint: true`, and their effects come from TOOL_EFFECTS on origin/main.
            const writes: Record<string, { effects: string; idempotent: boolean; destructive: boolean }> = {
                // `hinweise_ok` → external
                mark_hint_done: { effects: 'external', idempotent: true, destructive: false },
                // `buchung_bestaetigen` → external
                confirm_classification: { effects: 'external', idempotent: true, destructive: false },
                // `erstattung_entscheiden` → external (the `ja` and the `nein` branch)
                link_refund: { effects: 'external', idempotent: true, destructive: false },
                reject_refund_candidate: { effects: 'external', idempotent: true, destructive: false },
                // `erstattung_entscheiden` → external (the `loesen` branch)
                resolve_refund: { effects: 'external', idempotent: true, destructive: false },
                // `buchung_aufteilen` → external
                save_split: { effects: 'external', idempotent: true, destructive: false },
                unassign_split: { effects: 'external', idempotent: true, destructive: false },
                // `projekt_zuordnen` → external
                assign_project: { effects: 'external', idempotent: true, destructive: false },
                // `projekt_zuordnen`'s take-back: the existing action only writes the ledger → local
                unassign_project: { effects: 'local', idempotent: true, destructive: false },
                // `laufende_kosten_entscheiden` → local
                decide_recurring_cost: { effects: 'local', idempotent: true, destructive: false },
                // `record_classification` → local
                record_classification_decision: { effects: 'local', idempotent: true, destructive: false },
                remove_classification_decision: { effects: 'local', idempotent: false, destructive: false },
            };
            for (const [name, want] of Object.entries(writes)) {
                const action = CATALOG[name];
                expect(action).toBeDefined();
                expect(action.effects).toBe(want.effects);
                expect(Boolean(action.idempotent)).toBe(want.idempotent);
                expect(Boolean(action.destructive)).toBe(want.destructive);
            }
        });

        await it('keeps the reads reads, so a question never needs a write grant', async () => {
            for (const name of [
                'explain_figure',
                'calculate_available_funds',
                'list_hints',
                'list_bookings_to_review',
                'list_refunds',
                'list_splits',
                'show_project_result',
                'list_recurring_costs',
                'read_master_data',
                'compute_cross_checks',
                'read_decision_log',
                'read_period_status',
                'euer_report',
                'uste_report',
                'gewst_report',
                'feststellung_report',
            ]) {
                expect(CATALOG[name].effects).toBe('read');
            }
        });

        await it('keeps the capability on the action, not in a name table', async () => {
            // The tools were listed in TAX_ONLY_TOOLS; the capability now sits on the action, so
            // the tax guard refuses the same calls under the new names.
            expect(CATALOG['read_master_data'].requiresCapability).toBe('taxFiling');
            expect(CATALOG['compute_cross_checks'].requiresCapability).toBe('taxFiling');
            expect(CATALOG['read_period_status'].requiresCapability).toBe('taxFiling');
            expect(CATALOG['uste_report'].requiresCapability).toBe('vatReturn');
            expect(CATALOG['gewst_report'].requiresCapability).toBe('tradeTax');
            expect(CATALOG['feststellung_report'].requiresCapability).toBe('taxFiling');
            // The mixed ones keep no capability — they work for a bookkeeping-only entity.
            expect(CATALOG['euer_report'].requiresCapability).toBeUndefined();
            expect(CATALOG['list_hints'].requiresCapability).toBeUndefined();
            expect(CATALOG['list_refunds'].requiresCapability).toBeUndefined();
        });

        await it('lets the decisions run on their own, as the tools did', async () => {
            // The tools stood in AUTONOMOUS_TOOLS on origin/main. The catalog actions carry no
            // approval flag, so the derived tier is the same one.
            for (const name of [
                'mark_hint_done',
                'confirm_classification',
                'link_refund',
                'reject_refund_candidate',
                'resolve_refund',
                'save_split',
                'unassign_split',
                'assign_project',
                'unassign_project',
                'decide_recurring_cost',
                'record_classification_decision',
                'remove_classification_decision',
            ]) {
                expect(catalogToolTier(name)).toBe('autonomous');
            }
        });

        await it('keeps nothing here behind a person and nothing behind a secret', async () => {
            // No action of this group asks the person's approval: none of them books a Storno, signs
            // a return or transmits to ELSTER. And none of them carries a secret — the PIN, the
            // keystore and the ERiC setup stay person-only.
            for (const name of [
                'mark_hint_done',
                'confirm_classification',
                'link_refund',
                'reject_refund_candidate',
                'resolve_refund',
                'save_split',
                'unassign_split',
                'assign_project',
                'unassign_project',
                'decide_recurring_cost',
                'record_classification_decision',
                'remove_classification_decision',
                'explain_figure',
                'calculate_available_funds',
                'list_hints',
                'list_bookings_to_review',
                'list_refunds',
                'list_splits',
                'show_project_result',
                'list_recurring_costs',
                'read_master_data',
                'compute_cross_checks',
                'read_decision_log',
                'read_period_status',
            ]) {
                expect(CATALOG[name].approval).toBeUndefined();
                expect(CATALOG[name].personOnly).toBeUndefined();
                expect(CATALOG[name].selfQueueing).toBeUndefined();
            }
        });

        await it('transmits nothing to ELSTER: no group action submits or signs', async () => {
            // ADR 0008 and #299: the transmission is the person's. The submission stays a
            // hand-written tool in the filing group (`request_submission`), the withheld tools are
            // `submit_filing` and `sign_off_filing`.
            const transmitting = Object.values(CATALOG).filter(
                (action) => action.group === 'elster' && action.effects !== 'read' && action.approval,
            );
            expect(transmitting.map((action) => action.name)).toStrictEqual([]);
        });

        await it('keeps the split amount in EUR, as the core type has it', async () => {
            // The parts of a split are gross EUR (the core multiplies by 100 to store cents). The
            // old hand tool said so, and a description that says "cents" would make an agent enter
            // 119.00 as 119 — a factor of 100.
            const shape = (CATALOG['save_split'].input as unknown as { shape: Record<string, unknown> }).shape;
            // zod v4: `parts` is optional → array → object. Walk the `def` chain, the `unwrap()` of
            // the optional and the `element` of the array.
            const optional = shape.parts as { def?: { innerType?: { element?: { shape?: Record<string, unknown> } } } };
            const part = optional.def?.innerType?.element;
            const betrag = part?.shape?.betrag;
            // zod v4 keeps the description in the global registry, not on the schema.
            const described = globalRegistry.get(betrag as never)?.description ?? '';
            expect(described).toMatch(/EUR/);
            expect(described).not.toMatch(/cents/);
        });

        await it('offers the Bewirtung preset, as the hand-written tool did', async () => {
            // `buchung_aufteilen` offered `bewirtung=true`; the catalog action did not. The
            // conversion must not lose the capability, so the action carries it now.
            const shape = (CATALOG['save_split'].input as unknown as { shape: Record<string, unknown> }).shape;
            expect(Object.keys(shape)).toContain('bewirtung');
            expect(Object.keys(shape)).toContain('vatRate');
        });
    });
};
