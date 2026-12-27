/**
 * What a document says about a contract, as a proposal a person accepts field by field: the shape of it, and
 * what accepting makes of it. Reading the document is `actions/contracts-extract.ts`.
 */

import {
    CONTRACT_CYCLES,
    type ContractCycle,
    type ContractInput,
    NOTICE_UNITS,
    type NoticeUnit,
} from '@steuererklaerung/store/model';

/** The contract fields this extraction can fill, in the order a frontend shows them. */
export const CONTRACT_PROPOSAL_FIELDS = [
    'counterparty',
    'contractNumber',
    'amount',
    'cycle',
    'startDate',
    'initialTermMonths',
    'renewalMonths',
    'noticeValue',
    'noticeUnit',
    'autoRenewal',
] as const;

export type ContractProposalField = (typeof CONTRACT_PROPOSAL_FIELDS)[number];

/** Everything a contract field can hold here — serializable, so the proposal survives JSON/D-Bus. */
export type ContractProposalValue = string | number | boolean;

export interface ContractFieldSuggestion {
    field: ContractProposalField;
    /** What the document says. Never null: a field it does not state is left out of the proposal. */
    value: ContractProposalValue;
    /** 0…1 as the model reported it — a hint for the person, never a threshold the app applies. */
    confidence: number;
    /** The verbatim passage the value was read from, so it can be checked against the document. */
    snippet: string;
    /** The contract's value today; null when it has none, undefined while creating one. */
    current?: ContractProposalValue | null;
    /** False when accepting this field would change nothing. */
    differs: boolean;
}

/** A read document, ready for a human to confirm. Nothing is written until they do. */
export interface ContractProposal {
    /** The contract this would fill, or null when it would create one. */
    contractId: string | null;
    documentRef: string;
    /** Only the fields the document states, {@link CONTRACT_PROPOSAL_FIELDS} order. */
    fields: ContractFieldSuggestion[];
    /** Plain-language caveats: no text, text cut short, nothing found. */
    hints: string[];
    /** The model that answered, when the provider reports one. */
    model?: string;
}

const text = (v: ContractProposalValue): string | undefined => (typeof v === 'string' ? v : undefined);
const count = (v: ContractProposalValue): number | undefined => (typeof v === 'number' ? v : undefined);
const flag = (v: ContractProposalValue): boolean | undefined => (typeof v === 'boolean' ? v : undefined);
const oneOf = <T extends string>(values: readonly T[], v: ContractProposalValue): T | undefined =>
    typeof v === 'string' && (values as readonly string[]).includes(v) ? (v as T) : undefined;

/**
 * The ledger write an accepted field becomes. The schema already fixed the type per field; the
 * guards here are what keeps that promise visible to the compiler — a mismatch writes `undefined`,
 * which `saveContract` reads as "leave this field alone".
 */
function assign(input: ContractInput, field: ContractProposalField, value: ContractProposalValue): void {
    switch (field) {
        case 'counterparty':
            input.counterparty = text(value);
            return;
        case 'contractNumber':
            input.contractNumber = text(value);
            return;
        case 'amount':
            input.amount = count(value);
            return;
        case 'cycle':
            input.cycle = oneOf<ContractCycle>(CONTRACT_CYCLES, value);
            return;
        case 'startDate':
            input.startDate = text(value);
            return;
        case 'initialTermMonths':
            input.initialTermMonths = count(value);
            return;
        case 'renewalMonths':
            input.renewalMonths = count(value);
            return;
        case 'noticeValue':
            input.noticeValue = count(value);
            return;
        case 'noticeUnit':
            input.noticeUnit = oneOf<NoticeUnit>(NOTICE_UNITS, value);
            return;
        case 'autoRenewal':
            input.autoRenewal = flag(value);
            return;
    }
}

/**
 * Turn the fields a person ticked into one {@link ContractInput} — pure, so the dialog, the CLI and
 * a test all agree on what "accept these" means. A field that was not accepted is absent from the
 * result and therefore unchanged; an accepted field the proposal does not carry is ignored rather
 * than cleared, because "the AI did not find it" is not an instruction to empty it.
 */
export function contractInputFromProposal(
    proposal: ContractProposal,
    accept: readonly ContractProposalField[],
): ContractInput {
    const wanted = new Set(accept);
    const input: ContractInput = proposal.contractId ? { id: proposal.contractId } : {};
    for (const suggestion of proposal.fields) {
        if (wanted.has(suggestion.field)) assign(input, suggestion.field, suggestion.value);
    }
    return input;
}

/** The fields that would really change something — what a frontend ticks by default. */
export function changedFields(proposal: ContractProposal): ContractProposalField[] {
    return proposal.fields.filter((f) => f.differs).map((f) => f.field);
}
