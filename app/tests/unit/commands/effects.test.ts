/**
 * The classification of every MCP write tool (ADR 0006 step 1b): `local` or `external`.
 *
 * The table decides whether an action's writes and its journal row commit in ONE transaction. A
 * tool that is mislabelled `local` holds the ledger's write lock across a network call; a tool
 * mislabelled `external` only loses the atomicity. So the table has to name EVERY write tool, and
 * the test builds the REAL list from the registration code — a second hand-maintained list would
 * drift exactly like the table does.
 */
import { describe, expect, it } from '@gjsify/unit';

import { DEFAULT_SYNC_CONFIG } from '../../../src/core/config/schema/paperless.ts';
import type { AppContext } from '../../../src/core/context.ts';
import { describeMcpTools } from '../../../src/frontends/mcp/server.ts';
import { TOOL_EFFECTS } from '../../../src/frontends/mcp/command-layer.ts';

export default async () => {
    await describe('tool effects', async () => {
        // Registration only reads `ctx.config`; the handlers are never invoked, so no network
        // and no ledger is touched.
        const writeTools = describeMcpTools({ config: DEFAULT_SYNC_CONFIG } as unknown as AppContext)
            .flatMap((group) => group.tools)
            .filter((tool) => !tool.readOnly)
            .map((tool) => tool.name);

        await it('finds the write tools by the real registration code', async () => {
            // A context too bare would make a group throw while registering, and `describeMcpTools`
            // swallows that — so the ends are checked, not just the middle.
            expect(writeTools.length).toBeGreaterThan(0);
            expect(writeTools.includes('save_contact')).toBe(true);
            expect(writeTools.includes('submit_filing')).toBe(true);
        });

        await it('names every write tool in the table', async () => {
            const missing = writeTools.filter((name) => !(name in TOOL_EFFECTS));
            expect(missing).toStrictEqual([]);
        });

        await it('has no entry for a tool that does not exist', async () => {
            const stale = Object.keys(TOOL_EFFECTS).filter((name) => !writeTools.includes(name));
            expect(stale).toStrictEqual([]);
        });

        await it('classifies every tool as local or external', async () => {
            for (const name of writeTools) {
                expect(['local', 'external']).toContain(TOOL_EFFECTS[name]);
            }
        });
    });
};
