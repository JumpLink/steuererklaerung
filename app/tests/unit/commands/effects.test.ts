/**
 * The classification of every MCP write tool (ADR 0006 step 1b): `local` or `external`.
 *
 * The classification decides whether an action's writes and its journal row commit in ONE
 * transaction. Every MCP tool is a catalog action now, so the catalog says it (`effects`) and the
 * command layer reads it from there; there is no second table to drift. The test builds the REAL
 * tool list from the registration code and checks every write is classified.
 */
import { describe, expect, it } from '@gjsify/unit';

import { DEFAULT_SYNC_CONFIG } from '../../../src/core/config/schema/paperless.ts';
import type { AppContext } from '../../../src/core/context.ts';
import { CATALOG_EFFECTS } from '../../../src/core/commands/catalog/index.ts';
import { describeMcpTools } from '../../../src/frontends/mcp/server.ts';

export default async () => {
    await describe('tool effects', async () => {
        // Registration only reads `ctx.config`; the handlers are never invoked, so no network
        // and no ledger is touched.
        const allTools = describeMcpTools({ config: DEFAULT_SYNC_CONFIG } as unknown as AppContext).flatMap(
            (group) => group.tools,
        );
        const writeTools = allTools.filter((tool) => !tool.readOnly).map((tool) => tool.name);

        await it('finds the write tools by the real registration code', async () => {
            // A context too bare would make a group throw while registering, and `describeMcpTools`
            // swallows that — so the ends are checked, not just the middle.
            expect(writeTools.length).toBeGreaterThan(0);
            expect(writeTools.includes('request_submission')).toBe(true);
        });

        await it('takes every tool’s effects from the catalog', async () => {
            // A generated READ is not a write tool at all (ADR 0006 step 2b): it changes nothing,
            // so it is not in `writeTools` and its effect is `read`.
            for (const tool of allTools) {
                if (CATALOG_EFFECTS[tool.name] === 'read') {
                    expect(writeTools.includes(tool.name)).toBe(false);
                    continue;
                }
                expect(writeTools.includes(tool.name)).toBe(true);
                expect(['local', 'external']).toContain(CATALOG_EFFECTS[tool.name]);
            }
        });
    });
};
