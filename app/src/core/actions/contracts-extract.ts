/**
 * Verträge, ADR 0004 step 5 — read a contract's term and payment data off one of its documents and
 * hand it back as a PROPOSAL the person confirms, field by field.
 *
 * **Nothing here writes.** A Kündigungsfrist that is wrong by a month is a contract that renews for
 * another year, so the extraction may not be the thing that decides it. This module reads the
 * document, validates the answer and returns what it read together with the contract's current
 * value and the verbatim passage each value came from; the write stays
 * {@link saveContractRecord}, called by the frontend after a human said yes. Same shape as
 * `suggestZvEFromDocument` in `zve.ts`, for the same reason.
 *
 * **Where the prompt may go.** The job runs through `getLLMProvider()` + `completeJson()`, the one
 * path every one-shot job uses (ADR 0002). With `LLM_PROVIDER=opencode` that is `OpencodeProvider`,
 * which hands {@link LOTSMAN_MODEL_POLICY} (`denyFreeHostedModels`) to lotsman's `runJob`, and `runJob`
 * checks the policy BEFORE the prompt leaves this machine: a free hosted model fails as
 * `JobError('denied')`, a model lotsman cannot identify as `'unknown-model'`, and both arrive here as
 * an `AiJobError` of the same kind. A contract document names the counterparty, the account it is
 * paid from and often an IBAN — exactly the data that must not become somebody's free tier.
 *
 * `claude` and `scaleway` carry no policy, deliberately: neither is a model marketplace. Each talks
 * to one vendor on this person's own subscription or API key, so there is no free hosted model to
 * select and nothing for a policy to refuse. If either ever gains a model choice, the policy belongs
 * in that provider next to opencode's — not re-implemented per action.
 *
 * **Strict, not lenient.** Unlike the invoice extraction (`lenientNumber`, where a dropped field is
 * one empty Paperless field among many), a wrongly-typed answer fails the whole job here. The
 * result is shown to a person who confirms it: a clear "the AI answer does not match the expected
 * format" they can retry beats an answer that silently lost half its fields and looks complete.
 */

import { z } from 'zod';

import type { DmsProvider } from '@steuererklaerung/dms';
import { CONTRACT_CYCLES, type ContractRecord, NOTICE_UNITS } from '@steuererklaerung/store';

import { completeJson, getLLMProvider } from '../clients/llm/index.ts';
import { assistantOffMessage, isAssistantEnabled } from '../config/assistant-preference.ts';
import {
    CONTRACT_PROPOSAL_FIELDS,
    type ContractFieldSuggestion,
    type ContractProposal,
    type ContractProposalField,
} from '../contracts/proposal.ts';
import { absent } from '../lib/ai-schema.ts';
import { _ } from '../lib/i18n.ts';
import { buildContractExtractionUserPrompt, CONTRACT_EXTRACTION_SYSTEM_PROMPT } from '../lib/prompts.ts';
import { loadContract } from './contracts.ts';
import { getDocumentWithText } from './dms/inbox.ts';
import { resolveEntityDms } from './link-candidates.ts';

/** Longest passage kept per field — enough to recognise the sentence, short of quoting the document. */
export const SNIPPET_MAX_CHARS = 200;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const enumOf = <T extends string>(values: readonly T[]) => z.enum(values as unknown as [T, ...T[]]);

/**
 * One field as the model answers it: the value, how sure it is, and the passage it read it from.
 * The snippet is required — a value nobody can point at in the document is not checkable, and the
 * prompt tells the model to omit the field instead.
 */
const reading = <T extends z.ZodTypeAny>(value: T) =>
    z.preprocess(
        absent,
        z
            .object({
                value,
                confidence: z.number().min(0).max(1),
                snippet: z
                    .string()
                    .trim()
                    .min(1)
                    .transform((s) => s.slice(0, SNIPPET_MAX_CHARS)),
            })
            .optional(),
    );

/** The answer of the extraction job; every key optional, absent = not stated in the document. */
export const ContractReadingSchema = z.object({
    counterparty: reading(z.string().trim().min(1)),
    contract_number: reading(z.string().trim().min(1)),
    start_date: reading(z.string().regex(ISO_DATE)),
    initial_term_months: reading(z.number().int().nonnegative()),
    renewal_months: reading(z.number().int().nonnegative()),
    notice_value: reading(z.number().int().nonnegative()),
    notice_unit: reading(enumOf(NOTICE_UNITS)),
    auto_renewal: reading(z.boolean()),
    amount: reading(z.number().nonnegative()),
    cycle: reading(enumOf(CONTRACT_CYCLES)),
});

export type ContractReading = z.output<typeof ContractReadingSchema>;

/** Answer key per field — the prompt speaks snake_case, the ledger camelCase. */
const ANSWER_KEY: Record<ContractProposalField, keyof ContractReading> = {
    counterparty: 'counterparty',
    contractNumber: 'contract_number',
    amount: 'amount',
    cycle: 'cycle',
    startDate: 'start_date',
    initialTermMonths: 'initial_term_months',
    renewalMonths: 'renewal_months',
    noticeValue: 'notice_value',
    noticeUnit: 'notice_unit',
    autoRenewal: 'auto_renewal',
};

/**
 * Build the proposal from an answer and the contract it is for — the pure half, shared with the
 * tests so the diff can be checked without a model.
 */
export function buildContractProposal(
    reading: ContractReading,
    context: { contractId: string | null; documentRef: string; current?: ContractRecord; model?: string },
): ContractProposal {
    const fields: ContractFieldSuggestion[] = [];
    for (const field of CONTRACT_PROPOSAL_FIELDS) {
        const answered = reading[ANSWER_KEY[field]];
        if (!answered) continue;
        const current = context.current?.[field];
        fields.push({
            field,
            value: answered.value,
            confidence: answered.confidence,
            snippet: answered.snippet,
            ...(context.current ? { current } : {}),
            differs: current !== answered.value,
        });
    }
    const hints: string[] = [];
    if (fields.length === 0) {
        hints.push(_('The document states none of the contract fields — enter them by hand.'));
    }
    return {
        contractId: context.contractId,
        documentRef: context.documentRef,
        fields,
        hints,
        ...(context.model ? { model: context.model } : {}),
    };
}

/**
 * Translate a contract document ref (`paperless:<id>`, or a built-in id) into the id the resolved
 * provider knows. Fails loud on a ref from the other back-end instead of asking for a document that
 * would be somebody else's.
 */
export function providerDocumentId(provider: DmsProvider, documentRef: string): string {
    const ref = documentRef.trim();
    if (!ref) throw new Error(_('No document given.'));
    const prefixed = /^(builtin|paperless):(.+)$/.exec(ref);
    if (!prefixed) return ref;
    const [, dms, id] = prefixed;
    if (dms !== provider.kind) {
        throw new Error(_('This document belongs to a different document store than the contract — nothing was read.'));
    }
    return id;
}

export interface SuggestContractOptions {
    /** The document to read, as it is linked to the contract: `paperless:<id>` or a built-in id. */
    documentRef: string;
    /** Fill this contract: its entity picks the document store, its values make the diff. */
    contractId?: string;
    /** Required without a contract (creating one): whose document store holds the document. */
    entityId?: string;
    /** Cancels the AI call; it then fails as an `AiJobError` of kind `'cancelled'`. */
    signal?: AbortSignal;
}

/**
 * Read the contract data off one document and return it as a proposal.
 *
 * @throws when the AI is off or not configured, when the contract or document is unknown, and
 * `AiJobError` for every way the job itself can fail — `'denied'` when the selected model may not
 * see this data.
 */
export async function suggestContractFromDocument(opts: SuggestContractOptions): Promise<ContractProposal> {
    if (!isAssistantEnabled()) throw new Error(assistantOffMessage());
    // Before any document is read: an unconfigured engine must not look like a failed extraction.
    const provider = getLLMProvider();

    const detail = opts.contractId ? loadContract(opts.contractId) : undefined;
    if (opts.contractId && !detail) throw new Error(`Unbekannter Vertrag ${opts.contractId}`);
    const current = detail?.contract;
    const entityId = current?.entityId ?? opts.entityId;
    if (!entityId) {
        throw new Error(_('Without a contract the workspace entity is needed to find the document.'));
    }

    const dms = resolveEntityDms(entityId).provider;
    const doc = await getDocumentWithText(dms, providerDocumentId(dms, opts.documentRef));
    if (!doc.text?.trim()) {
        return {
            contractId: opts.contractId ?? null,
            documentRef: opts.documentRef,
            fields: [],
            hints: [_('The document has no readable text — enter the contract data by hand.')],
        };
    }

    const { value, model } = await completeJson(provider, {
        system: CONTRACT_EXTRACTION_SYSTEM_PROMPT,
        user: buildContractExtractionUserPrompt(doc.text, {
            title: doc.title,
            correspondent: doc.correspondent,
            contractName: current?.name ?? null,
        }),
        maxTokens: 2048,
        schema: ContractReadingSchema,
        ...(opts.signal ? { signal: opts.signal } : {}),
    });

    const proposal = buildContractProposal(value, {
        contractId: opts.contractId ?? null,
        documentRef: opts.documentRef,
        ...(current ? { current } : {}),
        ...(model ? { model } : {}),
    });
    if (doc.textTruncated) {
        proposal.hints.push(_('Only the beginning of the document was read — check the fields against the original.'));
    }
    return proposal;
}
