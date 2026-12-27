import { describe, it, expect, beforeEach, afterEach } from '@gjsify/unit';
import { setAssistantOfferedOverride } from '../../../src/core/config/assistant-offered.ts';
import { setAssistantEnabledOverride } from '../../../src/core/config/assistant-preference.ts';
import { ClaudeAgentProvider, getLLMProvider, OpencodeProvider } from '../../../src/core/clients/llm/index.ts';
import { aiJobsOffered, llmProviderName } from '../../../src/core/config/ai-engine.ts';

export default async () => {
    await describe('getLLMProvider', async () => {
        // Which provider gets built is only a question in a build that offers the assistant; that
        // a build without one builds none is assistant-offered.test.ts.
        beforeEach(() => {
            setAssistantOfferedOverride(true);
            setAssistantEnabledOverride(true);
        });
        afterEach(() => {
            setAssistantOfferedOverride(null);
            setAssistantEnabledOverride(null);
        });

        await it('defaults to the assistant’s own agent, so that one login does for the chat and every job', async () => {
            const { LLM_PROVIDER: before } = process.env;
            delete process.env.LLM_PROVIDER;
            try {
                expect(llmProviderName()).toBe('opencode');
                expect(getLLMProvider()).toBeInstanceOf(OpencodeProvider);
                process.env.LLM_PROVIDER = ' Scaleway ';
                expect(llmProviderName()).toBe('scaleway');
            } finally {
                if (before === undefined) delete process.env.LLM_PROVIDER;
                else process.env.LLM_PROVIDER = before;
            }
        });

        await it('offers to read a document only with the person’s yes and an AI', async () => {
            const { LLM_PROVIDER: before } = process.env;
            delete process.env.LLM_PROVIDER;
            try {
                expect(aiJobsOffered()).toBe(true);
                process.env.LLM_PROVIDER = 'Aus';
                expect(aiJobsOffered()).toBe(false);
                delete process.env.LLM_PROVIDER;
                setAssistantEnabledOverride(false);
                expect(aiJobsOffered()).toBe(false);
            } finally {
                if (before === undefined) delete process.env.LLM_PROVIDER;
                else process.env.LLM_PROVIDER = before;
            }
        });

        await it('builds the Claude Agent provider when it is named', async () => {
            const p = getLLMProvider({ provider: 'claude' });
            expect(p).toBeInstanceOf(ClaudeAgentProvider);
            expect(p.name).toBe('claude-agent');
        });

        await it('honours a model override', async () => {
            const p = getLLMProvider({ provider: 'claude', model: 'claude-opus-4-8' });
            expect(p.model).toBe('claude-opus-4-8');
        });

        await it('throws on an unknown provider', async () => {
            expect(() => getLLMProvider({ provider: 'gpt' })).toThrow(/Unknown LLM_PROVIDER/);
        });
    });
};
