/**
 * LLMProvider backed by lotsman's headless job API (`runJob`) — ADR 0002, step 4.
 *
 * Each call is one job: a fresh agent process, one session, one turn, closed on every path. It
 * runs against the same agent, data directory and login as the lotsman assistant pane
 * (`actions/assistant/lotsman-embed.ts`). A free hosted model is refused before the prompt leaves this machine.
 *
 * **The agent has no tool at all** (`limits` without a server, lotsman's ADR 0062). A job hands it the text of a
 * document somebody else wrote, which may try to steer it, and declining permissions alone would not hold an
 * agent that does not ask. The person's own agent may be the one that runs, so this is what keeps their
 * shell, files and servers out of it.
 *
 * lotsman is loaded lazily, like the Agent SDK in `claude-agent-provider.ts`: building this provider
 * (engine status, the factory) must not cost the agent's import, and nothing spawns until a job runs.
 *
 * **Failures are `AiJobError`s built from lotsman's `JobError.kind` alone.** `JobError.output` (the
 * model's answer) and `JobError.cause` (the parser's complaint) describe a private document and
 * are dropped here, so no log line downstream can print them.
 */

import { z, type ZodType } from 'zod';

import type { AgentCommand, AgentHandle, OpenAgentOptions } from '@lotsman/core';

import { lotsmanDataRoot } from '../../actions/assistant/data-dir.ts';
import { AiJobError, isAiJobErrorKind } from './job-error.ts';
import { emptyTelemetry } from './types.ts';
import type { LLMCompleteOptions, LLMJsonOptions, LLMJsonResult, LLMProvider, LLMResult } from './types.ts';

/** Shown as the model when none is configured: the agent then uses its own current model. */
export const OPENCODE_AGENT_MODEL = 'agent default';

export interface OpencodeProviderOptions {
    /** Model id as the agent names it (opencode: `provider/model`). Default: `LLM_MODEL`, else the agent's own. */
    model?: string;
    /** Test seams — the real ones resolve the agent and the data root like the assistant pane. */
    command?: AgentCommand;
    cwd?: string;
    open?: (options: OpenAgentOptions) => Promise<AgentHandle>;
    timeoutMs?: number;
}

/** `complete()` is a job too; its answer is wrapped so `runJob` has JSON to read. */
const TextAnswer = z.object({ text: z.string() });

export class OpencodeProvider implements LLMProvider {
    readonly name = 'opencode';
    readonly model: string;
    private readonly configuredModel: string | undefined;

    constructor(private readonly options: OpencodeProviderOptions = {}) {
        this.configuredModel = options.model || process.env.LLM_MODEL?.trim() || undefined;
        this.model = this.configuredModel ?? OPENCODE_AGENT_MODEL;
    }

    async complete(opts: LLMCompleteOptions): Promise<LLMResult> {
        const { value, telemetry } = await this.completeJson({ ...opts, schema: TextAnswer });
        return { text: value.text, telemetry };
    }

    async completeJson<T>(opts: LLMJsonOptions<T>): Promise<LLMJsonResult<T>> {
        const started = Date.now();
        const lotsman = await import('@lotsman/core');
        const embed = await import('../../actions/assistant/lotsman-embed.ts');
        let command = this.options.command;
        let picked: string | null = null;
        if (!command) {
            const found = await embed.resolveLotsmanAgent();
            if (!found) throw new AiJobError('no-agent');
            command = found.agent.command;
            picked = found.model;
        }
        // What the person picked in the chat, unless this app or the environment names one.
        const model = opts.model || this.configuredModel || picked;
        const root = lotsmanDataRoot();
        const schema: ZodType<T> = opts.schema;
        try {
            const result = await lotsman.runJob({
                command,
                cwd: this.options.cwd ?? embed.ensureLotsmanDataRoot(root),
                prompt: `${opts.system}\n\n${opts.user}`,
                parse: (value) => schema.parse(value),
                schema: z.toJSONSchema(schema, { io: 'input' }),
                limits: embed.assistantJobLimits(this.options.cwd ?? root),
                modelPolicy: embed.LOTSMAN_MODEL_POLICY,
                ...(model ? { model } : {}),
                ...(opts.signal ? { signal: opts.signal } : {}),
                ...(this.options.open ? { open: this.options.open } : {}),
                ...(this.options.timeoutMs ? { timeoutMs: this.options.timeoutMs } : {}),
            });
            const telemetry = emptyTelemetry();
            telemetry.durationMs = Date.now() - started;
            return { value: result.value, telemetry, model: result.model };
        } catch (error) {
            if (error instanceof lotsman.JobError) {
                throw new AiJobError(isAiJobErrorKind(error.kind) ? error.kind : 'agent');
            }
            // Only a programmer error (runJob's TypeError) gets here; it carries no job data.
            throw error;
        }
    }
}
