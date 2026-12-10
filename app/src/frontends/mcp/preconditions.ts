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
 * Which row a tool's precondition names is decided by the tool's NAME, in
 * {@link TOOL_PRECONDITION_TABLES}. A tool without an entry simply has no precondition: the
 * field is then not part of its schema at all.
 */

import type { CommandPrecondition } from '../../core/commands/envelope.ts';

/** The input field every precondition-carrying write tool has. */
export const EXPECTED_ROW_HASH_FIELD = 'expected_row_hash';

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
export function preconditionOf(tool: string): { table: string; key: { column: string; input: string }[] } | null {
    return TOOL_PRECONDITION_TABLES[tool] ?? null;
}

/**
 * The key of the row a tool's precondition names, read from the tool's input.
 *
 * The input names the key columns in the tool's OWN spelling (`entity`/`kind`/`period` for a
 * filing, `id` for a contact or a contract); the key itself uses the store's column names.
 * Returns `null` when the input does not carry the whole key — there is no row to name yet, so
 * there is nothing to compare.
 */
export function preconditionKey(tool: string, input: Record<string, unknown>): Record<string, string | number> | null {
    const spec = preconditionOf(tool);
    if (!spec) return null;
    const key: Record<string, string | number> = {};
    for (const { column, input: field } of spec.key) {
        const value = input[field];
        if (value === undefined || value === null || value === '') return null;
        if (typeof value !== 'string' && typeof value !== 'number') return null;
        key[column] = value;
    }
    return key;
}

/**
 * The preconditions of a command, taken from the tool's input.
 *
 * The `expected_row_hash` field is read here and nowhere else; the caller strips it from the
 * input before the action sees it.
 */
export function preconditionsOf(tool: string, input: Record<string, unknown>): CommandPrecondition[] {
    if (!preconditionOf(tool)) return [];
    if (!(EXPECTED_ROW_HASH_FIELD in input)) return [];
    const hash = input[EXPECTED_ROW_HASH_FIELD];
    if (hash !== null && typeof hash !== 'string') return [];
    const key = preconditionKey(tool, input);
    // No key in the input → no row to name (a create without an id). There is nothing to compare,
    // so there is no precondition: the caller asked for a write, not for a guarded one.
    if (!key) return [];
    return [{ table: preconditionOf(tool)!.table, key, hash }];
}

/**
 * The tool's input without the precondition field.
 *
 * The action must never see `expected_row_hash`: it is not a field of the action's own schema,
 * and the journal's `input` is the action's data.
 */
export function stripPreconditionField(input: unknown): Record<string, unknown> {
    if (!input || typeof input !== 'object') return {};
    const copy = { ...(input as Record<string, unknown>) };
    delete copy[EXPECTED_ROW_HASH_FIELD];
    return copy;
}
