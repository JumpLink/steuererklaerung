/**
 * The one switch above every AI path: not offered → the preference answers `false` whatever the
 * settings say, and no provider can be built. Offered → the person's own answer counts, and only a yes is one.
 *
 * Both states are pretended here, so the suite is the same whichever way the constant stands.
 */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';

import { assistantOffered, setAssistantOfferedOverride } from '../../../src/core/config/assistant-offered.ts';
import {
    assistantOffMessage,
    isAssistantEnabled,
    setAssistantEnabledOverride,
} from '../../../src/core/config/assistant-preference.ts';
import type { UserSettings } from '../../../src/core/config/user-settings.ts';
import { getLLMProvider, setLLMProviderOverride } from '../../../src/core/clients/llm/index.ts';

/** A settings object with nothing in it but the answer under test. */
function settings(aiAssistant?: boolean): UserSettings {
    return { version: 1, welcomeCompleted: true, backup: { keep: 3 }, aiAssistant };
}

/** What `getLLMProvider` refuses with; empty when it builds one. */
function refusal(): string {
    setLLMProviderOverride(null); // no leftover seam from another suite
    try {
        getLLMProvider({ provider: 'opencode' });
        return '';
    } catch (err) {
        return err instanceof Error ? err.message : String(err);
    }
}

export default async () => {
    await describe('assistantOffered: a build without the assistant', async () => {
        beforeEach(() => {
            setAssistantOfferedOverride(false);
        });
        afterEach(() => {
            setAssistantOfferedOverride(null);
        });

        await it('overrides the person’s own yes without touching it', async () => {
            const user = settings(true);
            expect(assistantOffered()).toBe(false);
            expect(isAssistantEnabled(user)).toBe(false);
            // The settings object is the one the caller passed: nothing was written back to it.
            expect(user.aiAssistant).toBe(true);
        });

        await it('refuses to build an LLM provider', async () => {
            expect(refusal()).toBe('This version has no built-in AI assistant.');
        });
    });

    await describe('assistantOffered: a build with the assistant', async () => {
        beforeEach(() => {
            setAssistantOfferedOverride(true);
        });
        afterEach(() => {
            setAssistantEnabledOverride(null);
            setAssistantOfferedOverride(null);
        });

        await it('asks the person, and only a yes counts', async () => {
            expect(isAssistantEnabled(settings(true))).toBe(true);
            expect(isAssistantEnabled(settings(false))).toBe(false);
            expect(isAssistantEnabled(settings())).toBe(false);
        });

        await it('builds no LLM provider before that yes', async () => {
            setAssistantEnabledOverride(false);
            expect(refusal()).toBe(assistantOffMessage());
            setAssistantEnabledOverride(true);
            expect(refusal()).toBe('');
        });
    });
};
