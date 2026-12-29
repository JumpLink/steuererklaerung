/**
 * The action registry (ADR 0006): the named, versioned writes the command layer knows.
 *
 * An action is a name, the version of its input schema, a zod schema for that input and the
 * function that does the work. The registry is what the command layer looks a command up in —
 * and what the MCP server registers its write tools as, so a tool and a command name the same
 * thing instead of two parallel lists that drift.
 *
 * The input schema is a zod object: the MCP tools carry exactly such a shape (`inputSchema` is a
 * raw shape, which is what `z.object` takes), so a tool's schema becomes the action's schema
 * without a second copy.
 */

import type { z } from 'zod';
import type { McpGroup } from '../config/schema/app-settings.ts';
import type { Capability } from '../countries/types.ts';
import type { CommandOrigin } from './envelope.ts';
import { SECRET_FIELD } from './secret-fields.ts';

/**
 * Whether an input shape names a secret field — the same rule the redaction and the MCP layer use
 * (`pin`, `password`, `passwort`, `secret`, `token`, `apiKey`/`api_key`, `secretKey`/`secret_key`).
 *
 * The check is by NAME, at the TOP level only: the flag this serves is about the tool's schema,
 * and the schema's fields are the top-level ones.
 */
function hasSecretField(input: z.ZodObject<z.ZodRawShape>): boolean {
    return Object.keys(input.shape).some((name) => SECRET_FIELD.test(name));
}

/** The zod shape an action's input must have. */
export type ActionInputSchema = z.ZodObject<z.ZodRawShape>;

/**
 * What the transport knows about a call and the action cannot see in its input — today the MCP
 * request context. It travels beside the input, never inside it, so the journal's `input` stays
 * the action's own data.
 */
export interface CommandContext {
    /** The transport's request context (the MCP `extra`). */
    extra?: unknown;
    /** Where the call came from — set by the command layer, never by the caller. */
    origin?: CommandOrigin;
    /** Cancels the run. Only an action marked {@link ActionDefinition.cancellable} listens to it. */
    signal?: AbortSignal;
}

/**
 * What an action does BEYOND the ledger — the thing that decides how the command layer runs it.
 *
 *   - `local`: the action writes only to the SQLite ledger (or to a local file). Its writes and
 *     the journal row commit in ONE transaction, so a crash cannot leave a change without a trail.
 *   - `external`: the action can reach the network or spawn a process (Paperless, Qonto, FinTS,
 *     ERiC/ELSTER, mail, an LLM). A write transaction must NOT be held open across such a wait —
 *     it would block every other writer on the ledger for the length of the network call. The
 *     action runs first and the journal row follows, which is the order ADR 0006 point 5 wanted
 *     improved and § 14 fixes properly (two-phase: prepare, then commit).
 *   - `read`: the action changes NOTHING. It is not a command: no id, no journal row, no
 *     serialization. The command layer only validates the input and runs the action.
 */
export type ActionEffects = 'local' | 'external' | 'read';

/**
 * The row a write's `expectedRowHash` names: the table, and where the action's input carries each
 * column of the row's primary key.
 *
 * `input` is a path into the action's input: `id` for a top-level field, `input.id` for a field of
 * a nested object (the contact is `{ input: { id, … } }`).
 */
export interface ActionPrecondition {
    table: string;
    key: { column: string; input: string }[];
}

/** What makes the two runs of an `offline` action give the same rows. */
export interface OfflineRules {
    /** Where the input carries the id of a new row, and how such an id starts. Filled when empty. */
    newId?: { path: string; prefix: string };
    /** Write down what the action would otherwise take from the moment it runs (a time, "the running one"). */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the registry holds actions of every input type
    stamp?: (input: any, now: Date) => unknown;
    /** False when this call reaches another system and so cannot run on a copy. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the registry holds actions of every input type
    applies?: (input: any) => boolean;
    /** The row whose change by somebody else is a conflict. Default: the action's `precondition`. */
    row?: ActionPrecondition;
}

/**
 * What an action guards, declared ON the action — the one place a guard is written. A frontend
 * reads these fields and never keeps a second list keyed by a tool name.
 */
export interface ActionGuards {
    /**
     * The tax capability the call's entity must have (ADR 0001). A call for an entity whose tax
     * module lacks it is refused. The entity is the call's `entityId` (else `entity`); without
     * one, the default business entity — or the privat one with {@link defaultEntityKind}.
     */
    requiresCapability?: Capability;
    /** The entity kind an omitted entity falls back to. Only `privat` differs from the business default. */
    defaultEntityKind?: 'privat';
    /**
     * The row the write wants unchanged since the caller read it. The tool's input gains the
     * optional `expectedRowHash`; the check runs as a command precondition (see
     * `core/commands/preconditions.ts`).
     */
    precondition?: ActionPrecondition;
    /**
     * True when the action queues its own approval request (it checks something first, or the app
     * runs the call), so the generic approval queue must not wrap it.
     */
    selfQueueing?: boolean;
    /**
     * True when the person confirms the call at EVERY autonomy level, `full` included (an
     * unattended run never transmits to ELSTER, #299). Needs {@link selfQueueing} or `approval`:
     * something must hold the call back.
     */
    neverUnattended?: boolean;
    /**
     * What the write does on a device that only holds a copy of the books (ADR 0006, "Roles").
     *
     *   - `here`: it changes nothing in the books (this device's own settings, keys and backups, a
     *     file written for the person), so it runs on this device and leaves no journal row.
     *
     *   - `live`: it is sent to the main device and runs there, with the main device's credentials.
     *     Without a connection it is refused.
     *   - `offline`: like `live`, but the change also shows on the copy at once and waits there for
     *     the main device. For drafts and notes only, never for what gives a number, sends or books.
     *
     *   - `sealed`: like `live`, but it needs a secret the person types for this call. The secret is
     *     encrypted for the main device and is written down nowhere. Only for the app and the
     *     terminal, never for an agent.
     *
     * Unset, the write is refused there. An action with a secret, a person-only one and one that reads
     * or writes a file on this device cannot be `live` or `offline`.
     *
     * A read runs on the copy, which holds the same books. `live` sends it to the main device, for
     * what only that one has (ERiC, the certificate). It leaves no journal row there either.
     */
    onCopy?: 'here' | 'live' | 'offline' | 'sealed';
    /**
     * For a `live` read: true when this device can answer the call itself. Without the rule, or on
     * false, a copy asks the main device.
     */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the registry holds actions of every input type
    answersHere?: (input: any) => boolean | Promise<boolean>;
    /**
     * True when the person may leave this `live` write to be sent later (`RunActionOptions.mayWait`). It is
     * kept on the device until the main device is reachable, and shows in no list before that. For what
     * gets lost otherwise, such as the photo of a receipt.
     */
    mayWait?: boolean;
    /** How an `offline` action is made ready to run twice: now on the copy, later on the main device. */
    offline?: OfflineRules;
    /**
     * True when the call may wait minutes for the person (a TAN on the phone). Other commands do not
     * wait behind it. For `external` actions only: a `local` one holds the ledger's transaction.
     */
    waitsForPerson?: boolean;
    /** MCP `destructiveHint`: the write deletes or overwrites data. Default false. */
    destructive?: boolean;
    /** MCP `idempotentHint`: calling it again with the same input changes nothing more. Default false. */
    idempotent?: boolean;
}

/**
 * An action as the REGISTRY holds it: the input is `unknown`, because the registry looks an
 * action up by name and does not know its input type.
 */
export interface ActionDefinition extends ActionGuards {
    /** The action's name — the command's `action`. */
    name: string;
    /** The version of the input schema. Bumped when the input changes meaning. */
    schemaVersion: number;
    /** The input schema. A command whose input does not fit is REJECTED, not run. */
    input: ActionInputSchema;
    /**
     * What the action does, in words — for an AI agent that has to decide whether to call it.
     *
     * One or two sentences: what it changes, what it returns, what it touches besides the ledger.
     * The MCP server writes its tool descriptions in this style, and the catalog's descriptions are
     * written for the SAME reader: an agent that only sees the name and the schema.
     */
    description: string;
    /**
     * The TOOL GROUP the action belongs to — the domain it serves.
     *
     * The MCP server exposes a generated tool under the group of the action it exposes, so a
     * person who turns a domain off loses that domain's tools together. The group is therefore
     * part of the ACTION, not of the MCP layer: it is read where the action is written.
     *
     * It is OPTIONAL here, because the registry also holds the actions the command layer and the
     * CLI register — those have no tool group. The catalog actions, which DO become tools, are
     * defined through `defineCatalogAction` (see `core/commands/catalog/group.ts`), and there the
     * group is REQUIRED: a catalog action without a group would be a tool nobody could switch
     * off.
     */
    group?: McpGroup;
    /**
     * What the action does beyond the ledger. REQUIRED: the command layer has to know it, because
     * it decides whether the action's writes and the journal row can share one transaction. An
     * action whose effect is unknown is treated as `external` — the safe side, since an `external`
     * action only loses the atomicity, while a mislabelled `local` action would hold a write
     * transaction open across a network call.
     */
    effects: ActionEffects;
    /**
     * True when a READ reaches the NETWORK — the report asks Paperless for the invoices, the
     * probe pings Qonto.
     *
     * The flag exists because `effects` says what an action does to the WORLD, not where it
     * reaches: a read has no effect at all, and a read that asks a server is still a read. The
     * MCP annotation `openWorldHint` says exactly that — "this tool touches something outside
     * this process" — and an agent has to know it before it calls the tool.
     *
     * So the flag is the action's own, read where the action is written, and the MCP layer
     * DERIVES the annotation from it: a read without the flag is a local read
     * (`openWorldHint: false`), a read with it is a network read (`openWorldHint: true`).
     *
     * It is REQUIRED for a read: a read that reaches the network and does not say so would be
     * annotated as a local one, and the annotation would lie. `defineAction` refuses a read
     * without the flag.
     */
    network?: boolean;
    /**
     * True for an action only the primary may run (ADR 0006 point 1). Not checked yet — there
     * is no promotion, so every instance is the primary.
     */
    primaryOnly?: boolean;
    /**
     * True for an action only the PERSON may run — the agent must never run it, however it is
     * reached.
     *
     * An action is person-only when it
     *
     *   - (a) changes what the assistant or any agent may do: the autonomy level, the MCP groups,
     *     the approvals, the write tiers;
     *   - (b) records the person's own consent or acknowledgement (a privacy notice, a licence
     *     duty);
     *   - (c) changes where data or backups go, or how they are encrypted: the backup recipient
     *     and key, the sync targets, a DMS or remote endpoint;
     *   - (d) signs or submits.
     *
     * The reason is REQUIRED when the flag is set: the flag says "no", the reason says why, and
     * the reason is what a reader checks when the rule is questioned.
     */
    personOnly?: boolean;
    /**
     * Why this action is person-only — one line, required when {@link personOnly} is set.
     */
    personOnlyReason?: string;
    /**
     * True when the CLI runs this action only on a terminal, after a y/N that `--yes` cannot answer.
     *
     * The other person-only actions may run from a script the person wrote. This one may not: an agent
     * with a shell would otherwise decide its own approval requests or raise its own autonomy.
     */
    terminalOnly?: boolean;
    /**
     * True when an AGENT may call this action although its input carries a secret — because the
     * agent's tool does NOT carry that secret.
     *
     * The rule without this flag: an action whose input names a secret (`pin`, `password`, …)
     * is never offered to an agent, because the value would travel through the model provider.
     * With the flag the tool exists, and its schema DROPS every secret field — the agent cannot
     * pass a secret, so there is no secret on the way to the provider. The action then takes the
     * secret from a STORE the person filled (`ELSTER_PIN`, the OS keyring) and never from the
     * caller. When the store holds nothing, the action refuses with a message that names the way
     * to fill it — it never prompts.
     *
     * The flag is the action's own, so the rule is read where the action is written. It says
     * nothing about the CLI: the CLI is the person, and the person MAY pass the secret — hidden,
     * or over `--stdin`.
     */
    agentOmitsSecrets?: boolean;
    /**
     * The fields the agent's tool drops BESIDES the secrets — the ones that would let an agent
     * point the action at something else than the person's own setup.
     *
     * The list is explicit, never derived: a field that is not a secret by name can still be
     * dangerous (a certificate file the agent names is a certificate the agent picks), and only
     * the action knows which of its fields that is.
     */
    agentOmittedFields?: string[];
    /**
     * True for a write whose call waits for the person's approval — ADR 0008's middle tier.
     *
     * A person-only action is NEVER offered to an agent. An approval-gated one IS offered, but its
     * call queues: the person decides in the app, and only then does the write run. The two are
     * different doors: "nobody but me" (person-only) against "not without my nod" (approval).
     *
     * The flag belongs to the ACTION, so the rule is read where the action is written — a
     * generated catalog tool inherits the tier of the action it exposes, and the name is never
     * hard-coded in two places.
     */
    approval?: boolean;
    /**
     * Why this action needs the person's approval — one line, required when {@link approval} is set.
     *
     * The reason says what the person is being asked to approve: it is what a reader checks when
     * the gate is questioned.
     */
    approvalReason?: string;
    /**
     * For an action that reports failure in its result instead of throwing (an MCP tool answers
     * `isError: true`): the reason when `answer` is such a failure, otherwise `null`. The command is
     * then journalled as rejected, with the answer as it is.
     */
    rejection?: (answer: unknown) => string | null;
    /**
     * True when the action stops at `context.signal`. The CLI then turns Ctrl-C into that signal; for
     * every other action Ctrl-C ends the process as usual.
     */
    cancellable?: boolean;
    /**
     * What the journal stores of the answer, when the answer carries a secret the caller must see
     * once and the ledger must never keep (the archive key's recovery sheet). The caller still
     * gets the whole answer; only the journal row — and so a replay — gets this reduced one.
     */
    journalAnswer?: (answer: unknown) => unknown;
    /**
     * The action's own form of an input the transport reshaped (the MCP server carries bytes as
     * base64). Needed when the main device runs the action and not the transport's `run`.
     */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the registry holds actions of every input type
    ownInput?: (input: any) => Record<string, unknown>;
    /**
     * The work itself. Its result is the command's answer.
     *
     * The input is `any` here on purpose: the registry looks an action up by NAME and does not
     * know its input type, so the stored shape has to accept every action's `run` — and `run` is
     * contravariant in its input, so no other type does. The action itself is typed
     * ({@link TypedActionDefinition}) — there `run` sees the action's own input type.
     */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the registry holds actions of every input type
    run: (input: any, context?: CommandContext) => Promise<unknown> | unknown;
}

/**
 * An action as it was WRITTEN: the input type comes from the schema, so `run` sees the action's
 * own input and not `unknown`. Registering it takes the wider shape.
 */
export interface TypedActionDefinition<Input> extends Omit<ActionDefinition, 'run'> {
    run: (input: Input, context?: CommandContext) => Promise<unknown> | unknown;
}

const registry = new Map<string, ActionDefinition>();

/**
 * Define an action — a plain function, so an action can be written where it is implemented and
 * registered where the command layer is put together.
 *
 * The input type comes from the schema, so `run` sees the action's own input type and not
 * `unknown`.
 */
export function defineAction<Shape extends z.ZodRawShape>(
    definition: {
        name: string;
        schemaVersion: number;
        input: z.ZodObject<Shape>;
        /** What the action does, for an AI agent — one or two sentences. */
        description: string;
        /** What the action does beyond the ledger. REQUIRED — see {@link ActionEffects}. */
        effects: ActionEffects;
        /**
         * The tool group the action belongs to — see {@link ActionDefinition.group}. OPTIONAL here
         * (the command layer's own actions have none); the catalog actions require it through
         * `defineCatalogAction`.
         */
        group?: McpGroup;
        /**
         * True when a READ reaches the network. REQUIRED for a read — see
         * {@link ActionDefinition.network}.
         */
        network?: boolean;
        primaryOnly?: boolean;
        /** True when only the person may run this action — see {@link ActionDefinition.personOnly}. */
        personOnly?: boolean;
        /** Why only the person may run it. REQUIRED when `personOnly` is set. */
        personOnlyReason?: string;
        /** True when the CLI runs it only on a terminal — see {@link ActionDefinition.terminalOnly}. */
        terminalOnly?: boolean;
        /** True when an agent may call this action although its input carries a secret — see {@link ActionDefinition.agentOmitsSecrets}. */
        agentOmitsSecrets?: boolean;
        /** The fields the agent's tool drops besides the secrets — see {@link ActionDefinition.agentOmittedFields}. */
        agentOmittedFields?: string[];
        /** True when the person's approval is required before the write runs — see {@link ActionDefinition.approval}. */
        approval?: boolean;
        /** Why the person's approval is required. REQUIRED when `approval` is set. */
        approvalReason?: string;
        rejection?: (answer: unknown) => string | null;
        /** True when the action stops at `context.signal` — see {@link ActionDefinition.cancellable}. */
        cancellable?: boolean;
        journalAnswer?: (answer: unknown) => unknown;
        run(input: z.infer<z.ZodObject<Shape>>, context?: CommandContext): Promise<unknown> | unknown;
    } & ActionGuards,
): TypedActionDefinition<z.infer<z.ZodObject<Shape>>> {
    // The flag and the reason belong together: a person-only action without a reason is a rule
    // nobody can check, and a reason without the flag is a comment.
    if (definition.personOnly && !definition.personOnlyReason?.trim()) {
        throw new Error(
            `The action ${definition.name} is person-only, so it needs a personOnlyReason: what makes it one.`,
        );
    }
    if (!definition.personOnly && definition.personOnlyReason) {
        throw new Error(`The action ${definition.name} has a personOnlyReason but is not person-only.`);
    }
    // The same for the approval gate: the flag says "wait for the person", the reason says what
    // they are approving.
    if (definition.approval && !definition.approvalReason?.trim()) {
        throw new Error(
            `The action ${definition.name} needs an approval, so it needs an approvalReason: what the person approves.`,
        );
    }
    if (!definition.approval && definition.approvalReason) {
        throw new Error(`The action ${definition.name} has an approvalReason but needs no approval.`);
    }
    // A person-only action is never offered to an agent, so its approval gate would never be
    // reached. Refusing the combination keeps the two doors apart.
    if (definition.approval && definition.personOnly) {
        throw new Error(
            `The action ${definition.name} is person-only, so it needs no approval: the agent may not run it at all.`,
        );
    }
    // The network flag belongs to a READ: a write already says through `effects: 'external'`
    // that it may reach the network. And a read must say it — otherwise the MCP annotation
    // `openWorldHint` would be a guess, and a network read annotated as a local one lies to the
    // agent about where the data comes from.
    if (definition.effects === 'read' && typeof definition.network !== 'boolean') {
        throw new Error(
            `The read ${definition.name} needs a network flag: say whether it reaches the network (true) or only the local files (false).`,
        );
    }
    if (definition.effects !== 'read' && definition.network) {
        throw new Error(
            `The action ${definition.name} is not a read, so it does not need a network flag: a write says through its effects that it may reach the network.`,
        );
    }
    if (definition.waitsForPerson && definition.effects !== 'external') {
        throw new Error(`The action ${definition.name} waits for the person, so its effects have to be external.`);
    }
    const travels = definition.onCopy === 'live' || definition.onCopy === 'offline';
    // The secret of a read stays behind: the main device has its own (see `askMainDevice`).
    const secret = hasSecretField(definition.input);
    const leaksSecret = secret && !(definition.effects === 'read' && definition.agentOmitsSecrets);
    if (travels && (definition.personOnly || definition.neverUnattended || leaksSecret)) {
        throw new Error(`The action ${definition.name} may not be sent to the main device: it needs the person there.`);
    }
    if (definition.effects === 'read' && definition.onCopy && definition.onCopy !== 'live') {
        throw new Error(`The read ${definition.name} runs on a copy anyway; it can only be sent as live.`);
    }
    if (definition.onCopy === 'sealed' && !(definition.personOnly && secret)) {
        throw new Error(`The action ${definition.name} has nothing to seal: that is for the person's own secret.`);
    }
    if (definition.answersHere && !(definition.effects === 'read' && definition.onCopy === 'live')) {
        throw new Error(`The action ${definition.name} says when it answers here, but it is not a read that travels.`);
    }
    if (definition.mayWait && (definition.onCopy !== 'live' || definition.effects === 'read')) {
        throw new Error(`The action ${definition.name} may wait, but it is not a write that the main device does.`);
    }
    if (definition.offline && definition.onCopy !== 'offline') {
        throw new Error(`The action ${definition.name} has rules for offline use but does not allow it.`);
    }
    // The guards belong to a write: a read changes nothing, so there is nothing to be destructive
    // about and no row to precondition.
    if (
        definition.effects === 'read' &&
        (definition.destructive || definition.precondition || definition.selfQueueing || definition.neverUnattended)
    ) {
        throw new Error(
            `The read ${definition.name} changes nothing, so it cannot be destructive, preconditioned or self-queueing.`,
        );
    }
    if (definition.defaultEntityKind && !definition.requiresCapability) {
        throw new Error(`The action ${definition.name} names a defaultEntityKind but requires no capability.`);
    }
    // The flag that lets an agent call the action is only honest when the action really has a
    // secret in its input: otherwise the flag would say "the agent's tool drops the secrets" about
    // an action that has none, and the rule would lose its meaning.
    if (definition.agentOmitsSecrets && !hasSecretField(definition.input)) {
        throw new Error(
            `The action ${definition.name} says it omits the secrets for an agent, but its input names no secret field.`,
        );
    }
    // The omitted list is explicit, so it may not name a field the action does not have: a name
    // that names nothing is a rule nobody can check.
    for (const field of definition.agentOmittedFields ?? []) {
        if (!(field in definition.input.shape)) {
            throw new Error(
                `The action ${definition.name} omits the field "${field}" for an agent, but its input has no such field.`,
            );
        }
    }
    return {
        name: definition.name,
        schemaVersion: definition.schemaVersion,
        input: definition.input,
        description: definition.description,
        effects: definition.effects,
        group: definition.group,
        network: definition.network,
        primaryOnly: definition.primaryOnly,
        personOnly: definition.personOnly,
        personOnlyReason: definition.personOnlyReason,
        terminalOnly: definition.terminalOnly,
        agentOmitsSecrets: definition.agentOmitsSecrets,
        agentOmittedFields: definition.agentOmittedFields,
        approval: definition.approval,
        approvalReason: definition.approvalReason,
        rejection: definition.rejection,
        cancellable: definition.cancellable,
        journalAnswer: definition.journalAnswer,
        requiresCapability: definition.requiresCapability,
        defaultEntityKind: definition.defaultEntityKind,
        precondition: definition.precondition,
        selfQueueing: definition.selfQueueing,
        waitsForPerson: definition.waitsForPerson,
        onCopy: definition.onCopy,
        mayWait: definition.mayWait,
        offline: definition.offline,
        answersHere: definition.answersHere,
        neverUnattended: definition.neverUnattended,
        destructive: definition.destructive,
        idempotent: definition.idempotent,
        run: definition.run as (input: unknown, context?: CommandContext) => Promise<unknown> | unknown,
    };
}

/**
 * Put an action into the registry. An action registered twice under the same name is a bug — two
 * places that mean different things by one command name — so the second one is refused.
 */
export function registerAction(action: ActionDefinition): void {
    if (registry.has(action.name)) {
        throw new Error(`The action ${action.name} is already registered.`);
    }
    registry.set(action.name, action);
}

/** The action with that name, or `null` when the registry has never heard of it. */
export function getAction(name: string): ActionDefinition | null {
    return registry.get(name) ?? null;
}

/** Every registered action, by name. */
export function listActions(): ActionDefinition[] {
    return [...registry.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Drop every action — for tests that build a registry of their own. */
export function clearActions(): void {
    registry.clear();
}
