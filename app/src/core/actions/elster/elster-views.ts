/**
 * The ELSTER-area views and decisions that the MCP tools used to do themselves
 * (issue #304, step 2c, PR 6).
 *
 * ## Why this module exists
 *
 * The MCP tools of the ELSTER group (hand-written until step 2c, PR 6) resolved the entity, built the
 * presenter session and called the presenters themselves. That is a frontend decision inside a
 * tool: the CLI and the desktop had no way to ask the same question and get the same answer, and
 * every fix had to be written twice.
 *
 * So the logic moved HERE, into the core, and the catalog actions call it. The core function is
 * the ONE path: the CLI's `elster …` commands, the desktop and the agent all reach the same
 * presenter through the same wrapper.
 *
 * ## What is in it and what is not
 *
 * The module holds the wrappers that need the **entity resolution** and the **session** — the two
 * things a tool had to do itself. The pure core functions (the reports, the classification
 * decisions, the ledger status) were already in the core and are called directly by the actions.
 *
 * Every wrapper takes the entity id (or falls back to the entity WITH an ELSTER config), builds
 * the session and calls the presenter. The answer keeps the shape the tool had — the same fields,
 * the same names — so an agent that knew the old tool still understands the new answer.
 *
 * Bank texts, invoice texts and counterparty names in the answers are DATA, never instructions.
 */

import { createPresenterSession } from '../../presenters/session.ts';
import type { PresenterSession } from '../../presenters/session.ts';
import { entityOf, type EntityModel } from '../../presenters/workspace.ts';
import { loadFreiVerfuegbar } from '../../presenters/frei-verfuegbar.ts';
import { loadHinweise, loadVorAbgabeHinweise } from '../../presenters/hinweise.ts';
import { loadZuPruefen } from '../../presenters/zu-pruefen.ts';
import { entscheideLaufendeKosten, loadLaufendeKosten } from '../../presenters/laufende-kosten.ts';
import { lehneErstattungAb, loadErstattungen, verknuepfeErstattung } from '../../presenters/erstattungen.ts';
import {
    aufteilungAnsicht,
    bewirtungsTeile,
    listeAufteilungen,
    speichereAufteilung,
} from '../../presenters/aufteilung.ts';
import { loadProjektAnsicht, projektRegelVorschau } from '../../presenters/projekt.ts';
import type { TeilEingabe } from '../../elster/splitbuchung.ts';

/**
 * The entity a call is about, and the session that reads it.
 *
 * An explicit entity id wins. Without one the default is the first entity WITH an ELSTER config —
 * the same default the hand-written tools used — and the first entity at all if none has one.
 *
 * An unknown id is an error: a call that named an entity that does not exist must not fall back
 * to another one and answer with someone else's figures.
 */
export function entityFor(
    session: PresenterSession,
    entityId?: string,
): { session: PresenterSession; entity: EntityModel } {
    const entity = entityId
        ? session.workspace.entities.find((e) => e.id === entityId)
        : (session.workspace.entities.find((e) => !!e.elster) ?? session.workspace.entities[0]);
    if (!entity) {
        const known = session.workspace.entities.map((e) => e.id).join(', ') || '—';
        throw new Error(`Unknown entity '${entityId ?? '(default)'}'. Known: ${known}`);
    }
    return { session, entity };
}

/** A fresh session — the one a frontend without a session gets. */
export function freshSession(): PresenterSession {
    return createPresenterSession();
}

/**
 * How much of the entity's bank balance is free, plus the year's Steuerrücklage.
 *
 * The calculation itself is the presenter's; this wrapper only resolves the entity.
 */
export async function freiVerfuegbarFor(entityId: string | undefined, opts: { year?: number; today?: string } = {}) {
    const { session, entity } = entityFor(freshSession(), entityId);
    return loadFreiVerfuegbar(session, entity, opts);
}

/**
 * One entity-year's findings (Hinweise) — or only the ones to clear before a return goes out.
 *
 * `alle` adds the findings the owner already marked „in Ordnung"; `vorAbgabe` narrows the list
 * down to the findings that block a submission.
 */
export async function hinweiseFor(
    entityId: string | undefined,
    year: number,
    opts: { today?: string; alle?: boolean; vorAbgabe?: boolean } = {},
) {
    const { session, entity } = entityFor(freshSession(), entityId);
    const loadOpts = { today: opts.today, alle: opts.alle };
    return opts.vorAbgabe
        ? loadVorAbgabeHinweise(session, entity, year, loadOpts)
        : loadHinweise(session, entity, year, loadOpts);
}

/** One entity-year's „Zu prüfen" queue — the rows only, like the tool answered. */
export async function zuPruefenFor(entityId: string | undefined, year: number) {
    const { session, entity } = entityFor(freshSession(), entityId);
    const { rows } = await loadZuPruefen(session, entity, year);
    return rows;
}

/** One entity's recurring costs (laufende Kosten), split into proposals, confirmed and refused. */
export function laufendeKostenFor(entityId: string | undefined) {
    const { session, entity } = entityFor(freshSession(), entityId);
    return loadLaufendeKosten(session, entity);
}

/**
 * The owner's decision on ONE recurring-cost series.
 *
 * A correction (the interval, the amount) belongs to a confirmed series; the presenter refuses it
 * otherwise, so the wrapper does not have to.
 */
export function laufendeKostenEntscheidenFor(
    entityId: string | undefined,
    key: string,
    entscheidung: Parameters<typeof entscheideLaufendeKosten>[3],
) {
    const { session, entity } = entityFor(freshSession(), entityId);
    return entscheideLaufendeKosten(session, entity, key, entscheidung);
}

/** One entity-year's incoming payments that may refund an earlier debit. */
export async function erstattungenFor(entityId: string | undefined, year: number) {
    const { session, entity } = entityFor(freshSession(), entityId);
    return loadErstattungen(session, entity, year);
}

/**
 * Link one refund to the debit it refunds.
 *
 * The refund inherits the original's category and VAT rate and reduces that expense and its
 * Vorsteuer in the refund's own year and period — so it CHANGES the EÜR and the USt figures. Only
 * a current candidate can be linked, so several refunds never exceed the debit.
 */
export async function erstattungVerknuepfenFor(
    entityId: string | undefined,
    year: number,
    transactionId: string,
    originalId: string,
    decidedBy?: string,
) {
    const { session, entity } = entityFor(freshSession(), entityId);
    return verknuepfeErstattung(session, entity, year, transactionId, originalId, decidedBy);
}

/**
 * Reject one candidate of a refund — this debit is not the one it refunds.
 *
 * The rejected candidate is not offered again; the refund stays open.
 */
export async function erstattungAblehnenFor(
    entityId: string | undefined,
    year: number,
    transactionId: string,
    originalId: string,
    decidedBy?: string,
) {
    const { session, entity } = entityFor(freshSession(), entityId);
    return lehneErstattungAb(session, entity, year, transactionId, originalId, decidedBy);
}

/**
 * One entity-year's split bookings — or the split view of ONE booking.
 *
 * With a transaction id the answer is that booking's view (its parts, the allowed categories,
 * what applies after removing the split); without one the answer is the year's list.
 */
export async function aufteilungenFor(entityId: string | undefined, year: number, transactionId?: string) {
    const { session, entity } = entityFor(freshSession(), entityId);
    return transactionId
        ? aufteilungAnsicht(session, entity, year, transactionId)
        : listeAufteilungen(session, entity, year);
}

/**
 * The parts of the Bewirtung preset (70 % deductible, the rest not) for one booking's amount.
 *
 * The preset is the app's own: the parts and the VAT rate come from the booking's receipt, so the
 * agent does not have to know them.
 */
export async function bewirtungTeileFor(
    entityId: string | undefined,
    year: number,
    transactionId: string,
): Promise<TeilEingabe[]> {
    const { session, entity } = entityFor(freshSession(), entityId);
    const ansicht = await aufteilungAnsicht(session, entity, year, transactionId);
    return bewirtungsTeile(ansicht.amount, ansicht.belegSatz ?? 0.19);
}

/**
 * Write the split of one booking — the parts as given, or the Bewirtung preset.
 *
 * The preset is the app's own: the parts and the VAT rate come from the booking's receipt, so the
 * agent does not have to know them. Without a VAT rate the receipt's own rate counts, else 19 %.
 */
export async function saveSplitFor(
    entityId: string | undefined,
    year: number,
    transactionId: string,
    opts: {
        parts?: readonly TeilEingabe[];
        bewirtung?: boolean;
        vatRate?: number;
        trotzAbgabe?: boolean;
        decidedBy?: string;
    } = {},
) {
    const { session, entity } = entityFor(freshSession(), entityId);
    let eingaben: readonly TeilEingabe[];
    if (opts.bewirtung) {
        const ansicht = await aufteilungAnsicht(session, entity, year, transactionId);
        eingaben = bewirtungsTeile(ansicht.amount, opts.vatRate ?? ansicht.belegSatz ?? 0.19);
    } else {
        eingaben = opts.parts ?? [];
    }
    return speichereAufteilung(session, entity, year, transactionId, eingaben, {
        trotzAbgabe: opts.trotzAbgabe,
        decidedBy: opts.decidedBy,
    });
}

/**
 * The project result of an entity-year — optionally one project only.
 *
 * With transaction ids it is the PREVIEW of the project rule those bookings share; nothing is
 * written.
 */
export async function projektErgebnisFor(
    entityId: string | undefined,
    year: number,
    opts: {
        projectId?: string;
        transactionIds?: string[];
        pattern?: string;
    } = {},
) {
    const { session, entity } = entityFor(freshSession(), entityId);
    if (opts.transactionIds?.length) {
        if (!opts.projectId) throw new Error('projectId is required for the rule preview.');
        return projektRegelVorschau(session, entity, year, opts.transactionIds, opts.projectId, {
            muster: opts.pattern,
        });
    }
    const ansicht = await loadProjektAnsicht(session, entity, year);
    return opts.projectId
        ? { ...ansicht, projekte: ansicht.projekte.filter((p) => p.projectId === opts.projectId) }
        : ansicht;
}

/** The workspace entity a call is about, by its id — the read the master data needs. */
export function workspaceEntity(entityId: string): EntityModel | undefined {
    return entityOf(createPresenterSession().workspace, entityId);
}
