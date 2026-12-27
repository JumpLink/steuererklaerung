/** Store the answers to one intake topic: the one write behind the wizard and the assistant's proposals. */

import { resolveEntityEst } from '../../config/accessors.ts';
import type {
    EntlastungAnswers,
    HaushaltAnswers,
    KinderbetreuungAnswers,
    LohnersatzAnswers,
} from '../../elster/est-intake.ts';
import { intakeTopic, type EstIntakeProposal, type IntakeVorschau } from '../../elster/est-intake-topics.ts';
import { _, fmt } from '../../lib/i18n.ts';
import { applyEntlastungAlleinerziehende, applyHaushalt, applyKinderbetreuung, applyLohnersatz } from './est-intake.ts';

type Store = (entityId: string, year: number, kindIdnr: string, answers: unknown) => unknown;

const STORE: Record<string, Store> = {
    entlastung: (id, year, _kind, a) => applyEntlastungAlleinerziehende(id, year, a as EntlastungAnswers),
    kinderbetreuung: (id, year, kind, a) => applyKinderbetreuung(id, year, kind, a as KinderbetreuungAnswers),
    haushalt: (id, year, kind, a) => applyHaushalt(id, year, kind, a as HaushaltAnswers),
    lohnersatz: (id, year, _kind, a) => applyLohnersatz(id, year, a as LohnersatzAnswers),
};

/**
 * Apply a previously-built proposal — invoked by an explicit user approval (the „Übernehmen" click), never
 * by the model. `entityId`/`year` come from the trusted app/server scope (NOT from the proposal),
 * `kindIdnr` from the proposal. Throws on unknown topic.
 */
export function applyProposal(
    { topicId, answers, kindIdnr }: Pick<EstIntakeProposal, 'topicId' | 'answers' | 'kindIdnr'>,
    { entityId, year }: { entityId: string; year: number },
): IntakeVorschau {
    const topic = intakeTopic(topicId);
    const store = STORE[topicId];
    if (!topic || !store) throw new Error(fmt(_('Unknown tax topic “{id}”.'), { id: topicId }));
    store(entityId, year, kindIdnr ?? '', answers);
    return topic.vorschau(answers, { year, kindIdnr, est: resolveEntityEst(entityId) });
}
