/**
 * Refuse a call for an entity whose tax module lacks the capability the action needs (ADR 0001).
 *
 * Frontend-independent: the MCP server and the CLI both ask it with the rule the catalog action
 * declares (`requiresCapability`, `defaultEntityKind`).
 */

import { loadManifest, resolveEntity } from '../config/index.ts';
import { defaultEntityFor, findEntity } from '../config/entities.ts';
import { requireTaxModule } from './index.ts';
import type { Capability } from './types.ts';

/** What an action needs: the capability, and the entity kind an omitted entity falls back to. */
export interface TaxRule {
    capability: Capability;
    defaultKind?: 'privat';
}

/**
 * Throw a TaxModuleOffError when the call's entity has the module off. An unknown id or an
 * unreadable manifest is left to the action, which reports it in its own words.
 *
 * The call's entity is `entity` or `entityId`, whichever the input names it.
 */
export function refuseTaxRule(rule: TaxRule, args: unknown): void {
    const given = args as { entity?: unknown; entityId?: unknown } | undefined;
    const wanted = given?.entity ?? given?.entityId;
    let manifest;
    try {
        manifest = loadManifest();
    } catch {
        return;
    }
    const raw =
        typeof wanted === 'string' && wanted
            ? findEntity(manifest, wanted)
            : defaultEntityFor(manifest, rule.defaultKind);
    if (!raw) return;
    requireTaxModule(resolveEntity(manifest, raw.id), rule.capability);
}
