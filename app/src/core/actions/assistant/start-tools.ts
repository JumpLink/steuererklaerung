/**
 * The tools the assistant knows when a chat begins. The rest it switches on by name (`open_tools`,
 * `frontends/mcp/open-tools.ts`).
 *
 * Every tool an agent has is sent to the model again with every message: name, description and input. All of them
 * are 277 KB, about 70,000 tokens before the person has asked anything. That costs money, takes time and does not
 * fit a small model. So a chat begins with what is asked for every day, for what this person has set up. Nothing
 * is lost: `open_tools` names all the others, also those for something that is not set up.
 *
 * `tests/unit/assistant/start-size.test.ts` holds the size. A tool that is not needed in most weeks belongs there
 * only if something else leaves.
 */

import { capabilities, type Capabilities, type Capability } from '../../countries/index.ts';
import { hasQontoAccount } from '../../config/accessors.ts';
import type { Manifest } from '../../config/schema/manifest.ts';

/** What of the person's setup decides about the start. */
export interface AssistantSetup {
    readonly business: boolean;
    readonly household: boolean;
    readonly qonto: boolean;
    readonly paperless: boolean;
    readonly businessCan: Partial<Capabilities>;
    readonly householdCan: Partial<Capabilities>;
}

type Part = 'always' | 'business' | 'household' | 'qonto' | 'paperless';

const START: Readonly<Record<Part, readonly string[]>> = {
    always: [
        // Documents and bookings.
        'list_dms_inbox',
        'get_dms_document',
        'confirm_beleg_decision',
        'match_payment',
        'link_document_to_transaction',
        'search_transactions',
        'summarize_transactions',
        'sync_transactions',
        'list_bookings_to_review',
        'confirm_classification',
        'record_classification_decision',
        'explain_figure',
        // What there is to do and to pay.
        'list_hints',
        'list_upcoming_deadlines',
        'list_contracts',
        'list_recurring_costs',
        'show_config',
    ],
    business: [
        'euer_report',
        'ustva_report',
        'uste_report',
        'gewst_report',
        'tax_return_plan',
        'request_submission',
        'calculate_available_funds',
        'list_receivables',
        'list_outgoing_invoices',
        'get_outgoing_invoice',
        'save_outgoing_invoice_draft',
        'finalize_outgoing_invoice',
        'mark_outgoing_invoice_paid',
        'draft_reminder',
        'list_contacts',
        'save_contact',
        'list_projects',
        'start_tracking',
        'stop_tracking',
        'time_report',
    ],
    household: ['est_report', 'tax_return_plan', 'request_submission', 'compute_household_budget'],
    qonto: ['list_qonto_invoices'],
    paperless: ['search_paperless_documents', 'get_paperless_document'],
};

/** The setup a manifest describes; without a readable one, somebody who has set up nothing yet. */
export function assistantSetup(manifest: Manifest | null): AssistantSetup {
    const can = (kind: 'business' | 'household'): Partial<Capabilities> => {
        const all: Partial<Capabilities> = {};
        for (const entity of manifest?.entities ?? []) {
            if ((entity.kind === 'privat') !== (kind === 'household')) continue;
            for (const [name, on] of Object.entries(capabilities(entity))) if (on) all[name as Capability] = true;
        }
        return all;
    };
    const entities = manifest?.entities ?? [];
    return {
        business: entities.some(({ kind }) => kind !== 'privat'),
        household: entities.some(({ kind }) => kind === 'privat'),
        qonto: entities.some(({ accounts }) => hasQontoAccount(accounts)),
        paperless: entities.some(({ dms }) => dms?.type === 'paperless'),
        businessCan: can('business'),
        householdCan: can('household'),
    };
}

/** The tools a chat begins with. `capabilityOf`: what of the tax module a tool needs, from its catalog action. */
export function startTools(
    setup: AssistantSetup,
    capabilityOf: (tool: string) => Capability | undefined,
): ReadonlySet<string> {
    const usable = (tool: string, can: Partial<Capabilities>): boolean => {
        const needed = capabilityOf(tool);
        return needed === undefined || can[needed] === true;
    };
    return new Set([
        ...START.always,
        ...(setup.business ? START.business.filter((tool) => usable(tool, setup.businessCan)) : []),
        ...(setup.household ? START.household.filter((tool) => usable(tool, setup.householdCan)) : []),
        ...(setup.qonto ? START.qonto : []),
        ...(setup.paperless ? START.paperless : []),
    ]);
}

/** Every name in the lists above, for the test that compares them with the catalog. */
export function allStartTools(): string[] {
    return [...new Set(Object.values(START).flat())];
}
