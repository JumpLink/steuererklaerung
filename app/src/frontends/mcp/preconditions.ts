/**
 * The `expected_row_hash` field of the write tools (ADR 0006 point 7, step 1c).
 *
 * A write tool that changes a row can ask for that row to be UNCHANGED since the caller read it:
 * the caller passes the `rowHash` it saw, the primary compares it with the row as it is now, and
 * refuses the write when they differ.
 *
 * The field is OPTIONAL on every tool, and the three states mean three different things:
 *
 *   - the field is OMITTED: write unconditionally. This is what a caller does when it did not
 *     read the row (or when it does not care) — the old behaviour, unchanged.
 *   - the field carries a HASH: the row must still hash to it.
 *   - the field is `null`: the row must NOT exist yet. That is the precondition for a create: an
 *     agent that saw nothing must not overwrite a row somebody else created in the meantime.
 *
 * ## Why the field is stripped
 *
 * The field belongs to the COMMAND, not to the action: it says what the caller expected, not what
 * it wants changed. So it is removed from the tool's input before the handler sees it — the action
 * gets its own fields only — and it travels beside the input, as the envelope's preconditions.
 *
 * ## The mapping
 *
 * Which row a hand-written tool's precondition names is decided by the tool's NAME, in
 * {@link TOOL_PRECONDITION_TABLES}. A GENERATED tool declares it on its catalog action
 * (`precondition`), so the action is the one declaration and the generated tool's field is
 * `expectedRowHash`. A tool with neither simply has no precondition: the field is then not part of
 * its schema at all.
 */

import type { CommandPrecondition } from '../../core/commands/envelope.ts';
import type { ActionPrecondition } from '../../core/commands/registry.ts';
import { generatedCatalogAction } from './catalog-tools.ts';

/** The input field every precondition-carrying HAND-WRITTEN write tool has (snake_case, like its siblings). */
export const EXPECTED_ROW_HASH_FIELD = 'expected_row_hash';

/** The same field on a GENERATED tool: the catalog spells its inputs in camelCase. */
export const EXPECTED_ROW_HASH_FIELD_GENERATED = 'expectedRowHash';

/**
 * The description the field carries — the same words for every tool, so an agent reads one rule.
 */
export const EXPECTED_ROW_HASH_DESCRIPTION =
    'The rowHash you read for this row; null = the row must not exist yet; omit to write unconditionally. ' +
    'When the row changed since you read it, the call fails with the current rowHash and the row.';

/**
 * The write tools that take a precondition, and the row each of them names.
 *
 * `key` names the row by the columns of its PRIMARY KEY — the store's column names. `input` says
 * where the tool's own input carries each of them, because a tool spells them its own way: the
 * filing tools say `entity`, the store says `entity_id`.
 *
 * `save_contact` and `contracts_save` name the row by its id — which the caller only knows when
 * it UPDATES an existing row. A CREATE has no id yet, so the precondition there is "the row must
 * not exist", and the caller passes `expected_row_hash: null`.
 */
export const TOOL_PRECONDITION_TABLES: Readonly<
    Record<string, { table: string; key: { column: string; input: string }[] }>
> = {
    save_contact: { table: 'contacts', key: [{ column: 'id', input: 'id' }] },
    remove_contact: { table: 'contacts', key: [{ column: 'id', input: 'id' }] },
    contracts_save: { table: 'contracts', key: [{ column: 'id', input: 'id' }] },
    contracts_archive: { table: 'contracts', key: [{ column: 'id', input: 'id' }] },
    record_filing: {
        table: 'filings',
        key: [
            { column: 'entity_id', input: 'entity' },
            { column: 'kind', input: 'kind' },
            { column: 'period', input: 'period' },
        ],
    },
    remove_filing: {
        table: 'filings',
        key: [
            { column: 'entity_id', input: 'entity' },
            { column: 'kind', input: 'kind' },
            { column: 'period', input: 'period' },
        ],
    },
};

/** The table and key of a tool's precondition, or `null` when the tool has none. */
export function preconditionOf(tool: string): ActionPrecondition | null {
    // A generated tool's own action wins: it is the declaration, and the name table only knows the
    // hand-written tool that may still carry the same name until it is deleted.
    const action = generatedCatalogAction(tool);
    if (action) return action.precondition ?? null;
    return TOOL_PRECONDITION_TABLES[tool] ?? null;
}

/**
 * The name of the precondition field of a tool: `expected_row_hash` for a hand-written tool,
 * `expectedRowHash` for a generated one.
 */
export function preconditionFieldOf(tool: string): string {
    return generatedCatalogAction(tool) ? EXPECTED_ROW_HASH_FIELD_GENERATED : EXPECTED_ROW_HASH_FIELD;
}

/** The value at a dotted path (`input.id`) of a tool's input, or `undefined`. */
function valueAt(input: Record<string, unknown>, path: string): unknown {
    let cursor: unknown = input;
    for (const part of path.split('.')) {
        if (!cursor || typeof cursor !== 'object') return undefined;
        cursor = (cursor as Record<string, unknown>)[part];
    }
    return cursor;
}

/**
 * The key of the row a tool's precondition names, read from the tool's input.
 *
 * The input names the key columns in the tool's OWN spelling (`entity`/`kind`/`period` for a
 * hand-written filing tool, `entityId`/`kind`/`period` for the action, `id` for a contact or a
 * contract); the key itself uses the store's column names. Returns `null` when the input does not
 * carry the whole key — there is no row to name yet, so there is nothing to compare.
 */
export function preconditionKey(tool: string, input: Record<string, unknown>): Record<string, string | number> | null {
    const spec = preconditionOf(tool);
    if (!spec) return null;
    const key: Record<string, string | number> = {};
    for (const { column, input: field } of spec.key) {
        const value = valueAt(input, field);
        if (value === undefined || value === null || value === '') return null;
        if (typeof value !== 'string' && typeof value !== 'number') return null;
        key[column] = value;
    }
    return key;
}

/**
 * The preconditions of a command, taken from the tool's input.
 *
 * The precondition field is read here and nowhere else; the caller strips it from the input
 * before the action sees it.
 */
export function preconditionsOf(tool: string, input: Record<string, unknown>): CommandPrecondition[] {
    const spec = preconditionOf(tool);
    if (!spec) return [];
    const field = preconditionFieldOf(tool);
    if (!(field in input)) return [];
    const hash = input[field];
    if (hash !== null && typeof hash !== 'string') return [];
    const key = preconditionKey(tool, input);
    // No key in the input → no row to name (a create without an id). There is nothing to compare,
    // so there is no precondition: the caller asked for a write, not for a guarded one.
    if (!key) return [];
    return [{ table: spec.table, key, hash }];
}

/**
 * The tool's input without the precondition field.
 *
 * The action must never see the field: it is not a field of the action's own schema, and the
 * journal's `input` is the action's data. Without a `tool` the hand-written spelling is removed.
 */
export function stripPreconditionField(input: unknown, tool?: string): Record<string, unknown> {
    if (!input || typeof input !== 'object') return {};
    const copy = { ...(input as Record<string, unknown>) };
    delete copy[tool ? preconditionFieldOf(tool) : EXPECTED_ROW_HASH_FIELD];
    return copy;
}
