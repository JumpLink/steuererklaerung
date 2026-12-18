/**
 * What the catalog says about a write's own risks — derived, not written by hand.
 *
 * Two facts decide whether a catalog action may be exposed to an agent (ADR 0008):
 *
 *   1. **A secret in the input.** The action's schema names a field whose value is a credential
 *      (`pin`, `password`, `passwort`, `passphrase`, `secret`, `token`, `apiKey`/`api_key`,
 *      `secretKey`/`secret_key`, `identities`). Such a field would travel through the model
 *      provider on its way to the tool, so the action must not be offered to an agent at all. The
 *      words live in one rule (`core/commands/secret-fields.ts`), so the journal and this gate
 *      cannot drift apart.
 *   2. **A person-only write.** The action changes what the assistant may do, records the person's
 *      own consent, changes where the data or the backups go, or signs and submits. Only the
 *      person may run it — an agent that may change the gate governs itself, and an agent that may
 *      move the backup recipient holds the key to the data.
 *
 * Both are DERIVED from the catalog itself — the schemas for the first, the action's own flag for
 * the second — so a new action that carries a secret is caught when it appears, not when
 * somebody remembers to list it.
 *
 * The module lives in `core` because the tier of a write is a core decision (ADR 0008): the
 * MCP layer asks the core, never the other way round.
 */

import type { z } from 'zod';

import { SECRET_FIELD } from '../secret-fields.ts';
import { CATALOG } from './index.ts';

/**
 * Every field of a zod schema, at every depth — by NAME.
 *
 * The walk itself is {@link schemaFields}; this says what the collected field is called.
 */
function fieldNames(schema: z.ZodType, into: Set<string> = new Set()): Set<string> {
    return schemaFields(schema, '', into, { label: (name) => name });
}

/**
 * The ONE walk over a zod schema that every rule in this module is built on.
 *
 * The rules differ in what they collect — a name, a path, or the fields that hold bytes — so the
 * walk takes what to do with a field as an argument: `keep` decides whether the field is
 * collected, and `label` says what the collected field is called. One walk, three rules — instead
 * of three copies of the same switch that drift apart the first time zod renames a kind.
 *
 * The walk is over the schema's own structure, not over an example value: `z.object` contributes
 * its keys, `z.array` and `z.union` contribute their members', and a record's value schema
 * contributes its own fields. A field the schema does not name cannot be sent, so the walk finds
 * every field a caller can actually pass.
 *
 * @param schema the schema to walk
 * @param prefix the path of the field the schema sits at
 * @param into the set the fields are collected in
 * @param options `keep` decides whether a field is collected (by its name, its path or its own
 *   schema); `label` says what the collected field is called — its bare name or its path
 */
function schemaFields(
    schema: z.ZodType,
    prefix: string,
    into: Set<string>,
    options: {
        keep?: boolean | ((name: string, path: string, field: z.ZodType) => boolean);
        label?: (name: string, path: string) => string;
    },
): Set<string> {
    const keep = options.keep ?? true;
    const label = options.label ?? ((_name: string, path: string) => path);
    const def = (schema as unknown as { _def?: Record<string, unknown> })._def;
    if (!def) return into;
    // zod v4 names its kinds in lower case (`object`, `array`), v3 in camel case (`ZodObject`).
    const type = String(def.typeName ?? def.type ?? '').toLowerCase();
    const shape = def.shape as z.ZodRawShape | undefined;
    const collect = (name: string, path: string, value: z.ZodType) => {
        const wanted = typeof keep === 'function' ? keep(name, path, value) : keep;
        if (wanted) into.add(label(name, path));
        schemaFields(value, path, into, options);
    };
    switch (type) {
        case 'zodobject':
        case 'object': {
            for (const [key, value] of Object.entries(shape ?? {})) {
                collect(key, prefix ? `${prefix}.${key}` : key, value as z.ZodType);
            }
            break;
        }
        case 'zodrecord':
        case 'record': {
            // A record's value type is a schema, not a shape — walk it as one. The KEYS of a record
            // are the caller's own, so they cannot be named by the schema and cannot be checked.
            schemaFields(def.valueType as z.ZodType, prefix, into, options);
            break;
        }
        case 'zodarray':
        case 'array':
            // v4 calls the member `element`, v3 `innerType`/`type`.
            schemaFields((def.element ?? def.innerType) as z.ZodType, prefix, into, options);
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
            schemaFields(def.innerType as z.ZodType, prefix, into, options);
            break;
        case 'zodunion':
        case 'union':
        case 'zoddiscriminatedunion':
        case 'discriminatedunion': {
            for (const option of (def.options as z.ZodType[]) ?? []) {
                schemaFields(option, prefix, into, options);
            }
            break;
        }
        case 'zodintersection':
        case 'intersection':
            schemaFields(def.left as z.ZodType, prefix, into, options);
            schemaFields(def.right as z.ZodType, prefix, into, options);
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
    return action ? secretFieldsOfAction(action) : [];
}

/** The same, for an action the caller holds itself (a frontend that runs an action by instance). */
export function secretFieldsOfAction(action: { input: z.ZodType }): string[] {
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
function fieldPaths(schema: z.ZodType, prefix: string = '', into: Set<string> = new Set()): Set<string> {
    return schemaFields(schema, prefix, into, { label: (_name, path) => path });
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

/**
 * Whether an AGENT may call a catalog action although its input carries a secret — because the
 * agent's tool does not carry that secret.
 *
 * The flag is the ACTION's own (`agentOmitsSecrets`), so the rule is read where the action is
 * written: an action that says it takes the secret from a store the person filled says so once,
 * and the MCP layer follows it. Without the flag the rule stays exactly: an action with a secret
 * in its input is never offered to an agent.
 */
export function agentOmitsSecretsOf(actionName: string): boolean {
    return CATALOG[actionName]?.agentOmitsSecrets === true;
}

/**
 * The fields an agent's tool drops BESIDES the secrets — the action's own explicit list.
 *
 * The list is explicit, never derived: a field that is not a secret by name can still be
 * dangerous (a certificate file the agent names is a certificate the agent picks), and only the
 * action knows which of its fields that is.
 */
export function agentOmittedFieldsOf(actionName: string): string[] {
    return [...(CATALOG[actionName]?.agentOmittedFields ?? [])];
}

/**
 * The fields an agent's tool does NOT carry: every secret of the action plus the ones the action
 * names itself.
 *
 * The tool's schema drops them, so the agent cannot pass them — and so no secret travels through
 * the model provider on the way to the action.
 */
export function agentDroppedFieldsOf(actionName: string): string[] {
    return [...new Set([...secretFieldsOf(actionName), ...agentOmittedFieldsOf(actionName)])].sort();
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
    return action ? binaryFieldsOfAction(action) : [];
}

/** The same, for an action the caller holds itself. */
export function binaryFieldsOfAction(action: { input: z.ZodType }): string[] {
    return [...binaryFieldNames(action.input)].sort();
}

/** The binary fields of a schema, at every depth. */
function binaryFieldNames(schema: z.ZodType, into: Set<string> = new Set()): Set<string> {
    return schemaFields(schema, '', into, { keep: (_name, _path, field) => isBinarySchema(field) });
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
