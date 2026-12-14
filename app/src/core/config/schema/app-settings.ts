/**
 * Manifest section schema: `app` (built-in web assistant + externally-exposed MCP tool groups).
 *
 * This module OWNS the former workspace `assistant` + `mcp` settings (now folded under the manifest's
 * `app` key), plus the MCP tool-group list and the parse/default helpers. The standalone `workspace.ts`
 * loader is gone.
 */

import { z } from 'zod';

/**
 * The MCP tool groups — match the registerXTools(...) functions in mcp/server.ts.
 *
 * A group is a DOMAIN, not a file: it holds the hand-written tools of that domain AND the
 * generated tools of the catalog actions that serve it (the catalog action carries its own
 * `group`). So a person who turns a domain off loses that domain's tools, whichever of the two
 * kinds they are.
 *
 * The list grew with the catalog: four groups exist only for the generated tools, because their
 * clusters had no home among the hand-written ones — `workspace` (the manifest, the settings,
 * the journal, the backups), `projects` (projects, rules, time tracking), `filing` (the ELSTER
 * filing: XML, ERiC, sign-off, submission) and `financing` (the financing and budget
 * calculations).
 */
export const MCP_GROUPS = [
    'dms',
    'paperless',
    'qonto',
    'transactions',
    'reconcile',
    'documentWorkflow',
    'crossSystem',
    'elster',
    'invoices',
    'contacts',
    'contracts',
    'workspace',
    'projects',
    'filing',
    'financing',
] as const;
export type McpGroup = (typeof MCP_GROUPS)[number];

// Write-vs-read gating is derived from each tool's own `readOnlyHint` annotation
// (see mcp/server.ts) — no hand-maintained write-tool name list to drift out of sync.

const ALL_GROUPS_ON: Record<McpGroup, boolean> = Object.fromEntries(MCP_GROUPS.map((g) => [g, true])) as Record<
    McpGroup,
    boolean
>;

/**
 * How far the app's own assistant may act on its own (ADR 0008): `autonomous` writes freely except
 * for the few steps that wait for the person's approval; `confirm-writes` asks for every write;
 * `read-only` exposes no write tool at all; `full` asks for nothing but the ELSTER submission (the
 * person's own secrets and settings stay theirs at every level).
 */
export const ASSISTANT_AUTONOMY_LEVELS = ['autonomous', 'confirm-writes', 'read-only', 'full'] as const;
export type AssistantAutonomy = (typeof ASSISTANT_AUTONOMY_LEVELS)[number];
export const DEFAULT_ASSISTANT_AUTONOMY: AssistantAutonomy = 'autonomous';

/** Built-in web assistant (the Adwaita desktop app has none; both can expose MCP). */
const AssistantSchema = z
    .object({
        enabled: z.boolean().default(true),
        autonomy: z.enum(ASSISTANT_AUTONOMY_LEVELS).default(DEFAULT_ASSISTANT_AUTONOMY),
    })
    .default({ enabled: true, autonomy: DEFAULT_ASSISTANT_AUTONOMY });

/**
 * Which MCP tool groups are exposed (to external clients + the future internal agent).
 *
 * The shape is DERIVED from {@link MCP_GROUPS}, so a new group cannot be added to the list and
 * forgotten here. Every key defaults to `true` — a group that the manifest does not mention is
 * exposed, exactly as it was before the group existed. That is what keeps an OLD manifest
 * working: a manifest written before a group was introduced parses, and the new group is on.
 */
const McpGroupsSchema = z
    .preprocess(
        inheritSplitGroups,
        z.object(
            Object.fromEntries(MCP_GROUPS.map((group) => [group, z.boolean().default(true)])) as {
                [K in McpGroup]: z.ZodDefault<z.ZodBoolean>;
            },
        ),
    )
    .default(ALL_GROUPS_ON);

/**
 * Groups split out of an older group: new group → the group its tools came from. A manifest
 * written before the split has no key for the new group; it takes the old group's value, so a
 * group the person switched off does not come back on through the split (`filing` was part of
 * `elster`).
 */
const SPLIT_FROM: Partial<Record<McpGroup, McpGroup>> = { filing: 'elster' };

function inheritSplitGroups(value: unknown): unknown {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
    const groups = { ...(value as Record<string, unknown>) };
    for (const [group, from] of Object.entries(SPLIT_FROM)) {
        if (!(group in groups) && typeof groups[from] === 'boolean') groups[group] = groups[from];
    }
    return groups;
}

const McpSchema = z
    .object({
        /** Master switch for exposing MCP tools at all. */
        enabled: z.boolean().default(true),
        /** Per-group exposure (read tools follow the group; write tools also need allowWrite). */
        groups: McpGroupsSchema,
        /** Allow the mutating tools (update/link/push/sync/lock/…) to be exposed. */
        allowWrite: z.boolean().default(false),
    })
    .default({ enabled: true, groups: ALL_GROUPS_ON, allowWrite: false });

/** Background sync: minutes between automatic runs per source (0 = that source off). */
const SyncSchema = z
    .object({
        enabled: z.boolean().default(true),
        invoicesMinutes: z.number().int().min(0).default(15),
        transactionsMinutes: z.number().int().min(0).default(60),
        paperlessMinutes: z.number().int().min(0).default(30),
    })
    .default({ enabled: true, invoicesMinutes: 15, transactionsMinutes: 60, paperlessMinutes: 30 });

export const AppSettingsSchema = z.object({
    assistant: AssistantSchema,
    mcp: McpSchema,
    /** Lernmodus: show short plain-German explanations of the tax terms in every view (the "?" buttons). */
    lernmodus: z.boolean().default(false),
    sync: SyncSchema,
});

export type AssistantSettings = z.infer<typeof AssistantSchema>;
export type McpSettings = z.infer<typeof McpSchema>;
export type SyncSettings = z.infer<typeof SyncSchema>;
export interface AppSettings {
    assistant: AssistantSettings;
    mcp: McpSettings;
    lernmodus: boolean;
    sync: SyncSettings;
}

/** The manifest `app` section reuses the app-settings shape verbatim. */
export const AppSectionSchema = AppSettingsSchema;
export type AppSection = z.infer<typeof AppSectionSchema>;

/** Validate + normalise (fill defaults) an app-settings payload, e.g. from the settings UI. */
export function parseAppSettings(raw: unknown): AppSettings {
    return AppSettingsSchema.parse(raw);
}

/** Defaults when the manifest omits `app` (assistant on, MCP on, all groups, read-only, Lernmodus off). */
export function defaultAppSettings(): AppSettings {
    return {
        assistant: AssistantSchema.parse(undefined),
        mcp: McpSchema.parse(undefined),
        lernmodus: false,
        sync: SyncSchema.parse(undefined),
    };
}
