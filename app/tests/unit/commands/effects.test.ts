/**
 * The classification of every MCP write tool (ADR 0006 step 1b): `local` or `external`.
 *
 * The table decides whether an action's writes and its journal row commit in ONE transaction. A
 * tool that is mislabelled `local` holds the ledger's write lock across a network call; a tool
 * mislabelled `external` only loses the atomicity. So the table has to name EVERY write tool, and
 * the test builds the REAL list from the registration code — a second hand-maintained list would
 * drift exactly like the table does.
 *
 * ## The catalog's tools
 *
 * The GENERATED tools — the catalog actions that no hand-written tool does — are not in
 * {@link TOOL_EFFECTS}: their effects are the CATALOG's, and the command layer reads them from
 * there. So the table test covers the hand-written tools, and the catalog's own effects are
 * checked against the catalog.
 */
import { describe, expect, it } from '@gjsify/unit';

import { DEFAULT_SYNC_CONFIG } from '../../../src/core/config/schema/paperless.ts';
import type { AppContext } from '../../../src/core/context.ts';
import { CATALOG_EFFECTS } from '../../../src/core/commands/catalog/index.ts';
import { describeMcpTools } from '../../../src/frontends/mcp/server.ts';
import { TOOL_EFFECTS } from '../../../src/frontends/mcp/command-layer.ts';
import { generatedActions } from '../../../src/frontends/mcp/catalog-tools.ts';

export default async () => {
    await describe('tool effects', async () => {
        // Registration only reads `ctx.config`; the handlers are never invoked, so no network
        // and no ledger is touched.
        const allTools = describeMcpTools({ config: DEFAULT_SYNC_CONFIG } as unknown as AppContext).flatMap(
            (group) => group.tools,
        );
        const generated = new Set(generatedActions());
        const writeTools = allTools.filter((tool) => !tool.readOnly).map((tool) => tool.name);
        // The hand-written ones — the table's business.
        const handWrittenWrites = writeTools.filter((name) => !generated.has(name));

        await it('finds the write tools by the real registration code', async () => {
            // A context too bare would make a group throw while registering, and `describeMcpTools`
            // swallows that — so the ends are checked, not just the middle.
            expect(handWrittenWrites.length).toBeGreaterThan(0);
            expect(handWrittenWrites.includes('create_filing_snapshot')).toBe(true);
            expect(handWrittenWrites.includes('submit_filing')).toBe(true);
        });

        await it('names every write tool in the table', async () => {
            const missing = handWrittenWrites.filter((name) => !(name in TOOL_EFFECTS));
            expect(missing).toStrictEqual([]);
        });

        await it('has no entry for a tool that does not exist', async () => {
            const stale = Object.keys(TOOL_EFFECTS).filter((name) => !handWrittenWrites.includes(name));
            expect(stale).toStrictEqual([]);
        });

        await it('classifies every tool as local or external', async () => {
            for (const name of handWrittenWrites) {
                expect(['local', 'external']).toContain(TOOL_EFFECTS[name]);
            }
        });

        await it('takes the generated tools’ effects from the catalog', async () => {
            // A generated tool is not in the table: the CATALOG says what it touches, and the
            // command layer reads it from there. The table would only be a second truth.
            //
            // A generated READ is not a write tool at all (ADR 0006 step 2b): it changes nothing,
            // so it is not in `writeTools` and its effect is `read` — not `local`, not `external`.
            for (const name of generated) {
                expect(name in TOOL_EFFECTS).toBe(false);
                if (CATALOG_EFFECTS[name] === 'read') {
                    expect(writeTools.includes(name)).toBe(false);
                    expect(['local', 'external']).not.toContain(CATALOG_EFFECTS[name]);
                    continue;
                }
                expect(writeTools.includes(name)).toBe(true);
                expect(['local', 'external']).toContain(CATALOG_EFFECTS[name]);
            }
        });
    });
};
