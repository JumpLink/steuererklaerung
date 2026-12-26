/**
 * The app's own words for its tools: every change the assistant can make is asked about in a sentence, never in
 * the name of a function.
 */
import { describe, expect, it } from '@gjsify/unit';

import {
    assistantToolWords,
    ownToolName,
    toolsWithWords,
    wordsForWrite,
} from '../../../src/core/actions/assistant/tool-words.ts';
import { DEFAULT_SYNC_CONFIG } from '../../../src/core/config/schema/paperless.ts';
import type { AppContext } from '../../../src/core/context.ts';
import { describeMcpTools } from '../../../src/frontends/mcp/server.ts';

export default async () => {
    await describe('the words for this app’s tools', async () => {
        const tools = describeMcpTools({ config: DEFAULT_SYNC_CONFIG } as unknown as AppContext).flatMap(
            (group) => group.tools,
        );

        await it('has a sentence for every tool that changes something, and for nothing else', async () => {
            const writes = tools.filter((tool) => !tool.readOnly).map((tool) => tool.name);
            expect(toolsWithWords().sort()).toStrictEqual([...new Set(writes)].sort());
        });

        await it('says something about every tool that only reads', async () => {
            for (const { name } of tools.filter((tool) => tool.readOnly)) {
                const words = assistantToolWords({ kind: 'read', mcp: [{ server: 'steuererklaerung', tool: name }] });
                expect([name, words === null || words.title.includes('_')]).toStrictEqual([name, false]);
            }
        });

        await it('has words for looking for a tool, also when the agent does not say what kind of call it is', async () => {
            expect(assistantToolWords({ kind: 'other', title: 'steuererklaerung_open_tools' })).toStrictEqual({
                title: 'Look for a suitable function',
            });
        });

        await it('knows its own name in every form an agent writes it', async () => {
            for (const name of [
                'steuererklaerung.lock_period',
                'steuererklaerung_lock_period',
                'mcp__steuererklaerung__lock_period',
            ]) {
                expect(ownToolName(name)).toBe('lock_period');
                expect(assistantToolWords({ title: name })?.title).toBe(wordsForWrite('lock_period'));
            }
        });

        await it('lends its words to nobody else', async () => {
            expect(assistantToolWords({ title: 'lock_period' })).toBe(null);
            expect(assistantToolWords({ title: 'Lock a period' })).toBe(null);
            expect(assistantToolWords({ mcp: [{ server: 'other', tool: 'lock_period' }] })).toBe(null);
            // A change without words keeps its real name.
            expect(assistantToolWords({ kind: 'other', mcp: [{ server: 'steuererklaerung', tool: 'drop_all' }] })).toBe(
                null,
            );
            expect(wordsForWrite('constructor')).toBe(null);
        });
    });
};
