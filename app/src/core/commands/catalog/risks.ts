/**
 * What the catalog says about a write's own risks — derived, not written by hand.
 *
 * Three facts decide whether a catalog action may be exposed to an agent (ADR 0008):
 *
 *   1. **A secret in the input.** The action's schema names a field whose value is a credential
 *      (`pin`, `password`, `passwort`, `secret`, `token`, `apiKey`/`api_key`,
 *      `secretKey`/`secret_key`). Such a field would travel through the model provider on its way
 *      to the tool, so the action must not be offered to an agent at all.
 *   2. **A twin of a gated write.** The gated writes (a Festschreibung, a cancellation, a
 *      submission) are reserved for the person. An action that says the same thing under another
 *      name is a second, ungated door to the same write — so it must not be offered either.
 *   3. **A person-only write.** The action changes what the assistant may do, records the person's
 *      own consent, changes where the data or the backups go, or signs and submits. Only the
 *      person may run it — an agent that may change the gate governs itself, and an agent that may
 *      move the backup recipient holds the key to the data.
 *
 * The first two facts are DERIVED from the catalog itself — the schemas for the first, the names
 * for the second — so a new action that carries a secret is caught when it appears, not when
 * somebody remembers to list it. The third comes from the action's own `personOnly` flag, which the
 * catalog sets next to the action and explains with `personOnlyReason`.
 *
 * The module lives in `core` because the tier of a write is a core decision (ADR 0008): the
 * MCP layer asks the core, never the other way round.
 */

import type { z } from 'zod';

import { CATALOG } from './index.ts';

/**
 * The field names whose value is a secret — the same rule `redactSecrets` applies to the
 * journal's input. Matched at any depth, in camelCase and snake_case alike.
 */
export const SECRET_FIELD = /(pin|password|passwort|secret|token|api_?key|secret_?key)$/i;

/**
 * Every field name of a zod schema, at every depth.
 *
 * The walk is over the schema's own structure, not over an example value: `z.object` contributes
 * its keys, `z.array` and `z.union` contribute their members', and a record's value schema
 * contributes its own fields. A field the schema does not name cannot be sent, so the walk finds
 * every field a caller can actually pass.
 */
export function fieldNames(schema: z.ZodType, into: Set<string> = new Set()): Set<string> {
    const def = (schema as unknown as { _def?: Record<string, unknown> })._def;
    if (!def) return into;
    // zod v4 names its kinds in lower case (`object`, `array`), v3 in camel case (`ZodObject`).
    const type = String(def.typeName ?? def.type ?? '').toLowerCase();
    const shape = def.shape as z.ZodRawShape | undefined;
    switch (type) {
        case 'zodobject':
        case 'object': {
            for (const [key, value] of Object.entries(shape ?? {})) {
                into.add(key);
                fieldNames(value as z.ZodType, into);
            }
            break;
        }
        case 'zodrecord':
        case 'record': {
            // A record's value type is a schema, not a shape — walk it as one. The KEYS of a record
            // are the caller's own, so they cannot be named by the schema and cannot be checked.
            fieldNames(def.valueType as z.ZodType, into);
            break;
        }
        case 'zodarray':
        case 'array':
            // v4 calls the member `element`, v3 `innerType`/`type`.
            fieldNames((def.element ?? def.innerType) as z.ZodType, into);
            break;
        case 'zodoptional':
        case 'optional':
        case 'zodnullable':
        case 'nullable':
        case 'zoddefault':
        case 'default':
        case 'zodreadonly':
        case 'readonly':
        case 'zodnonoptional':
        case 'nonoptional':
        case 'zodcatch':
        case 'catch':
        case 'zodpipe':
        case 'pipe':
        case 'zodlazy':
        case 'lazy':
            fieldNames(def.innerType as z.ZodType, into);
            break;
        case 'zodunion':
        case 'union':
        case 'zoddiscriminatedunion':
        case 'discriminatedunion': {
            for (const option of (def.options as z.ZodType[]) ?? []) fieldNames(option, into);
            break;
        }
        case 'zodintersection':
        case 'intersection':
            fieldNames(def.left as z.ZodType, into);
            fieldNames(def.right as z.ZodType, into);
            break;
        default:
            break;
    }
    return into;
}

/**
 * The secret-bearing fields of a catalog action's input — the ones whose name ends in `pin`,
 * `password`, `passwort`, `secret`, `token`, `apiKey`/`api_key` or `secretKey`/`secret_key`.
 */
export function secretFieldsOf(actionName: string): string[] {
    const action = CATALOG[actionName];
    if (!action) return [];
    return [...fieldNames(action.input)].filter((name) => SECRET_FIELD.test(name)).sort();
}

/**
 * The input fields of a catalog action, by PATH — `settings.assistant.autonomy`, not just
 * `autonomy`.
 *
 * The path says WHERE a field lives in the input, and that is what makes a rule about a nested
 * field possible: an action whose input nests `assistant.autonomy` carries the autonomy setting
 * however deep it sits. The walk is the same one {@link fieldNames} makes, but it keeps the
 * prefix.
 */
export function fieldPaths(schema: z.ZodType, prefix: string = '', into: Set<string> = new Set()): Set<string> {
    const def = (schema as unknown as { _def?: Record<string, unknown> })._def;
    if (!def) return into;
    const type = String(def.typeName ?? def.type ?? '').toLowerCase();
    const shape = def.shape as z.ZodRawShape | undefined;
    switch (type) {
        case 'zodobject':
        case 'object': {
            for (const [key, value] of Object.entries(shape ?? {})) {
                const path = prefix ? `${prefix}.${key}` : key;
                into.add(path);
                fieldPaths(value as z.ZodType, path, into);
            }
            break;
        }
        case 'zodrecord':
        case 'record':
            fieldPaths(def.valueType as z.ZodType, prefix, into);
            break;
        case 'zodarray':
        case 'array':
            fieldPaths((def.element ?? def.innerType) as z.ZodType, prefix, into);
            break;
        case 'zodoptional':
        case 'optional':
        case 'zodnullable':
        case 'nullable':
        case 'zoddefault':
        case 'default':
        case 'zodreadonly':
        case 'readonly':
        case 'zodnonoptional':
        case 'nonoptional':
        case 'zodcatch':
        case 'catch':
        case 'zodpipe':
        case 'pipe':
        case 'zodlazy':
        case 'lazy':
            fieldPaths(def.innerType as z.ZodType, prefix, into);
            break;
        case 'zodunion':
        case 'union':
        case 'zoddiscriminatedunion':
        case 'discriminatedunion': {
            for (const option of (def.options as z.ZodType[]) ?? []) fieldPaths(option, prefix, into);
            break;
        }
        case 'zodintersection':
        case 'intersection':
            fieldPaths(def.left as z.ZodType, prefix, into);
            fieldPaths(def.right as z.ZodType, prefix, into);
            break;
        default:
            break;
    }
    return into;
}

/**
 * The input field PATHS of a catalog action that mention one of the words the person-only rule
 * names: `autonomy`, `approval`, `recipient` or `mcp`.
 *
 * The rule behind it: an action that carries the autonomy level, an approval decision, a backup
 * recipient or the MCP groups decides what the assistant may do — or where the data goes. Those
 * are the actions only the person may run, and the check is DERIVED from the schema, so an action
 * that gains such a field is caught when the field appears.
 */
export const PERSON_ONLY_FIELD = /(autonomy|approval|recipient|mcp)/i;

/** The paths of a catalog action's input that make it person-only by their name. */
export function personOnlyFieldPaths(actionName: string): string[] {
    const action = CATALOG[actionName];
    if (!action) return [];
    return [...fieldPaths(action.input)].filter((path) => PERSON_ONLY_FIELD.test(path)).sort();
}

/**
 * Whether a catalog action is PERSON-ONLY — only the person may run it.
 *
 * An action is person-only when it
 *
 *   - (a) changes what the assistant or any agent may do: the autonomy level, the MCP groups, the
 *     approvals, the write tiers;
 *   - (b) records the person's own consent or acknowledgement (a privacy notice, a licence duty);
 *   - (c) changes where data or backups go, or how they are encrypted: the backup recipient and
 *     key, the sync targets, a DMS or remote endpoint;
 *   - (d) signs or submits.
 *
 * The flag is the action's own (`personOnly`), with the reason next to it (`personOnlyReason`), so
 * the rule is read where the action is written — and a test checks that the two belong together.
 */
export function isPersonOnly(actionName: string): boolean {
    return CATALOG[actionName]?.personOnly === true;
}

/**
 * Why a catalog action is person-only — the reason the catalog wrote down, or `null` when the
 * action is not person-only.
 */
export function personOnlyReasonOf(actionName: string): string | null {
    return CATALOG[actionName]?.personOnlyReason ?? null;
}

/** Every catalog action that is person-only, by name. */
export function personOnlyActions(): string[] {
    return Object.keys(CATALOG)
        .filter((name) => isPersonOnly(name))
        .sort();
}

/**
 * Whether a catalog action needs the PERSON's approval before it runs — ADR 0008's middle tier.
 *
 * The flag is the action's own (`approval`), with the reason next to it (`approvalReason`), so the
 * rule is read where the action is written — and a test checks that the two belong together.
 *
 * An approval-gated action IS offered to an agent; its call queues until the person decides. That
 * is the difference to a person-only action, which is never offered at all.
 */
export function needsApproval(actionName: string): boolean {
    return CATALOG[actionName]?.approval === true;
}

/**
 * Why a catalog action needs the person's approval — the reason the catalog wrote down, or `null`
 * when the action is not approval-gated.
 */
export function approvalReasonOf(actionName: string): string | null {
    return CATALOG[actionName]?.approvalReason ?? null;
}

/**
 * The fields of a catalog action's input that carry BINARY data — bytes that cannot be written
 * in JSON.
 *
 * JSON is text. A field whose value is a `Uint8Array` (a file's bytes) has no JSON form, so a
 * schema that names one cannot be turned into a JSON Schema — the conversion fails outright
 * rather than losing the field. The MCP layer replaces such a field with its base64 twin
 * (`bytesBase64`), the way the catalog's own `import_account_file` already carries a file.
 *
 * The check is derived from the schema, so a new binary field is caught when it appears.
 */
export function binaryFieldsOf(actionName: string): string[] {
    const action = CATALOG[actionName];
    if (!action) return [];
    return [...binaryFieldNames(action.input)].sort();
}

/** The binary fields of a schema, at every depth. */
function binaryFieldNames(schema: z.ZodType, into: Set<string> = new Set()): Set<string> {
    const def = (schema as unknown as { _def?: Record<string, unknown> })._def;
    if (!def) return into;
    const type = String(def.typeName ?? def.type ?? '').toLowerCase();
    const shape = def.shape as z.ZodRawShape | undefined;
    switch (type) {
        case 'zodobject':
        case 'object': {
            for (const [key, value] of Object.entries(shape ?? {})) {
                if (isBinarySchema(value as z.ZodType)) into.add(key);
                binaryFieldNames(value as z.ZodType, into);
            }
            break;
        }
        case 'zodrecord':
        case 'record':
            binaryFieldNames(def.valueType as z.ZodType, into);
            break;
        case 'zodarray':
        case 'array':
            binaryFieldNames((def.element ?? def.innerType) as z.ZodType, into);
            break;
        case 'zodoptional':
        case 'optional':
        case 'zodnullable':
        case 'nullable':
        case 'zoddefault':
        case 'default':
        case 'zodreadonly':
        case 'readonly':
        case 'zodnonoptional':
        case 'nonoptional':
        case 'zodcatch':
        case 'catch':
        case 'zodpipe':
        case 'pipe':
        case 'zodlazy':
        case 'lazy':
            binaryFieldNames(def.innerType as z.ZodType, into);
            break;
        case 'zodunion':
        case 'union':
        case 'zoddiscriminatedunion':
        case 'discriminatedunion': {
            for (const option of (def.options as z.ZodType[]) ?? []) binaryFieldNames(option, into);
            break;
        }
        default:
            break;
    }
    return into;
}

/**
 * Whether a schema holds BYTES — a `Uint8Array` under an `instanceof` check.
 *
 * JSON has no bytes. A schema that names them cannot become a JSON Schema, so the field must be
 * carried as base64 over a JSON transport.
 *
 * The check is by BEHAVIOUR, not by reading zod's internals: zod v4 turns `z.instanceof(X)` into
 * a `custom` check that keeps the class private, so the schema is asked instead. A bytes schema
 * accepts a `Uint8Array` and refuses the empty string; a text schema does the opposite.
 */
function isBinarySchema(schema: z.ZodType): boolean {
    let acceptsBytes = false;
    try {
        acceptsBytes = schema.safeParse(new Uint8Array(0)).success;
    } catch {
        acceptsBytes = false;
    }
    if (!acceptsBytes) return false;
    // A text schema would refuse the bytes, so accepting them means the schema is about bytes.
    try {
        return !schema.safeParse('').success;
    } catch {
        return false;
    }
}

/**
 * Whether a catalog action is a TWIN of one of the gated writes — the same write under another
 * name.
 *
 * The catalog names a write after the VERB (`cancel_outgoing_invoice`), the MCP tools after the
 * OBJECT (`invoices_cancel`). So a twin is an action whose name is the gated tool's name, or whose
 * verb is the gated tool's verb.
 *
 * @param gated the gated tool names (approval or withheld) — the caller owns that list.
 */
export function isTwinOf(actionName: string, gated: readonly string[]): boolean {
    const verb = actionName.split('_')[0] ?? actionName;
    return gated.some((tool) => tool === actionName || (tool.split('_').pop() ?? tool) === verb);
}
