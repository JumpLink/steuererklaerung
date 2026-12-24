/**
 * The CLI flags of a catalog action, derived from its zod input (issue #304, step 1d-cli).
 *
 * A flag IS an input field, named exactly like the schema names it (camelCase), and the field's
 * `.describe()` is the flag's help. The kind of the flag follows the kind of the field:
 *
 *   - a string, number or boolean is a typed flag; an enum (or a union of string literals) a flag
 *     with `choices`;
 *   - an array of strings or numbers is a repeatable flag;
 *   - bytes (`Uint8Array`) take the path of a file;
 *   - everything else — an object, an array of objects, a union, a record — takes JSON.
 *
 * Optional, nullable and defaulted wrappers are looked through: whether a value is REQUIRED is
 * zod's business, the flag only says so in its help.
 */

import type { z } from 'zod';

import { binaryFieldsOfAction } from '../../core/commands/catalog/risks.ts';

type Scalar = 'string' | 'number';

export type FlagKind =
    | { kind: 'string' }
    | { kind: 'number' }
    | { kind: 'boolean' }
    | { kind: 'enum'; choices: string[] }
    | { kind: 'array'; item: Scalar }
    | { kind: 'binary' }
    | { kind: 'json' };

/** One flag: an input field of the action. */
export interface FlagSpec {
    /** The field's name, camelCase as in the schema. */
    name: string;
    kind: FlagKind;
    /** The field's `.describe()` text, or an empty string. */
    describe: string;
    /** True when the schema refuses the field being absent. */
    required: boolean;
    /** True when the field takes `null`: the word `null` on the command line is that value. */
    nullable: boolean;
}

type Def = Record<string, unknown> & { type?: string };

function defOf(schema: unknown): Def {
    return ((schema as { _def?: Def })._def ?? {}) as Def;
}

/** The wrapped schema of an optional / nullable / default / readonly / pipe, else `null`. */
function innerOf(schema: unknown): unknown {
    const def = defOf(schema);
    switch (def.type) {
        case 'optional':
        case 'nullable':
        case 'default':
        case 'prefault':
        case 'readonly':
        case 'nonoptional':
        case 'catch':
            return def.innerType;
        case 'pipe':
            return def.in;
        default:
            return null;
    }
}

/** The description of a field: its own, else the first one found under its wrappers. */
function descriptionOf(schema: unknown): string {
    let current: unknown = schema;
    for (let depth = 0; current && depth < 8; depth += 1) {
        const text = (current as { description?: unknown }).description;
        if (typeof text === 'string' && text !== '') return text;
        current = innerOf(current);
    }
    return '';
}

function unwrap(schema: unknown): unknown {
    let current = schema;
    for (let depth = 0; depth < 8; depth += 1) {
        const next = innerOf(current);
        if (!next) return current;
        current = next;
    }
    return current;
}

function isStructure(schema: unknown): boolean {
    const type = defOf(unwrap(schema)).type;
    return type === 'object' || type === 'record' || type === 'array';
}

/** The flag kind of a schema (wrappers already looked through). */
export function kindOf(schema: unknown): FlagKind {
    const inner = unwrap(schema);
    const def = defOf(inner);
    switch (def.type) {
        case 'string':
            return { kind: 'string' };
        case 'number':
            return { kind: 'number' };
        case 'boolean':
            return { kind: 'boolean' };
        case 'enum': {
            const values = Object.values((def.entries ?? {}) as Record<string, unknown>);
            return values.every((v) => typeof v === 'string')
                ? { kind: 'enum', choices: values as string[] }
                : { kind: 'json' };
        }
        case 'literal': {
            const values = (def.values ?? []) as unknown[];
            return values.every((v) => typeof v === 'string')
                ? { kind: 'enum', choices: values as string[] }
                : { kind: 'json' };
        }
        case 'union': {
            const options = ((def.options ?? []) as unknown[]).map((o) => kindOf(o));
            if (options.length > 0 && options.every((o) => o.kind === 'enum')) {
                const choices = options.flatMap((o) => (o as { choices: string[] }).choices);
                return { kind: 'enum', choices };
            }
            return { kind: 'json' };
        }
        case 'array': {
            const item = kindOf(def.element);
            if (item.kind === 'string' || item.kind === 'enum') return { kind: 'array', item: 'string' };
            if (item.kind === 'number') return { kind: 'array', item: 'number' };
            return { kind: 'json' };
        }
        default:
            return { kind: 'json' };
    }
}

/**
 * The flags of an action: one per top-level input field.
 *
 * A secret field is NOT among them — the caller filters it out (`secretFieldsOfAction`): a secret
 * as a flag would land in the shell history. The binary fields come from the same walk the MCP
 * layer uses.
 */
export function flagSpecsOf(action: { input: z.ZodObject<z.ZodRawShape> }): FlagSpec[] {
    const binary = new Set(binaryFieldsOfAction(action));
    return Object.entries(action.input.shape).map(([name, field]) => ({
        name,
        // An object whose keys are all optional also accepts a Uint8Array, so the behavioural
        // bytes check names it too; a field zod knows as an object is never bytes.
        kind: binary.has(name) && !isStructure(field) ? ({ kind: 'binary' } as FlagKind) : kindOf(field),
        describe: descriptionOf(field),
        required: !(field as z.ZodType).safeParse(undefined).success,
        nullable: (field as z.ZodType).safeParse(null).success,
    }));
}

/** The help text of a flag: the field's description plus what its kind asks for. */
export function helpOf(spec: FlagSpec): string {
    const hints: string[] = [];
    if (spec.kind.kind === 'number') hints.push('number');
    if (spec.kind.kind === 'json') hints.push('JSON');
    if (spec.kind.kind === 'binary') hints.push('path of a file');
    if (spec.kind.kind === 'array') hints.push(spec.kind.item === 'number' ? 'numbers, repeatable' : 'repeatable');
    if (spec.kind.kind === 'enum') hints.push(spec.kind.choices.join('|'));
    if (spec.nullable && spec.kind.kind !== 'json') hints.push('or null');
    if (spec.required) hints.push('required');
    const suffix = hints.length ? ` (${hints.join(', ')})` : '';
    return `${spec.describe}${suffix}`.trim();
}

/**
 * The number a person typed, or `null` when it cannot be read without guessing.
 *
 * A bank quote says „4,4 %" and „232.000 €". `Number('4,4')` is NaN, and `Number('232.000')` is 232 —
 * a plausible-looking wrong amount. So a comma is refused, and so is a point that could be the
 * thousands separator.
 */
export function numberFromFlag(text: string): number | null {
    const t = text.trim();
    if (!/^-?(\d+(\.\d+)?|\.\d+)$/.test(t)) return null;
    if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(t)) return null;
    return Number(t);
}

/** The yargs option a flag becomes. A number stays text here: {@link numberFromFlag} reads it. */
export function yargsOptionOf(spec: FlagSpec): Record<string, unknown> {
    const describe = helpOf(spec);
    switch (spec.kind.kind) {
        case 'boolean':
            return { type: 'boolean', describe };
        case 'enum':
            return { type: 'string', describe };
        case 'array':
            return { type: 'array', string: true, describe };
        default:
            return { type: 'string', describe };
    }
}
