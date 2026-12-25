/**
 * What crosses the thread boundary between the window and the read worker.
 *
 * Plain data only: results are the same JSON-shaped models the web API serves, and a failure is a
 * `SerializedError` (worker/reply.ts) rather than a thrown value.
 *
 * Pure TS — no gi://, so the tests and the Node build use it unchanged.
 */

import type { HomeModel } from '../../../core/elster/home.ts';
import type { FreiVerfuegbarModel } from '../../../core/elster/frei-verfuegbar.ts';
import type { AuswertungenData } from '../data/auswertungen.ts';
import type { EntityModel } from '../../../core/presenters/workspace.ts';
import type { EnrichedTxData } from '../../../core/presenters/buchungen.ts';
import type { ProjektAnsicht } from '../../../core/presenters/projekt.ts';
import type { EuerData } from '../../../core/presenters/steuer.ts';
import type { UsteAggregate } from '../../../core/elster/uste-aggregate.ts';
import type { GewstReport } from '../../../core/actions/elster/gewst.ts';
import type { FeststellungReport } from '../../../core/actions/elster/feststellung.ts';
import type { TaxReturnPlan } from '../../../core/actions/elster/wizard.ts';
import type { CrossCheckResult } from '../../../core/actions/elster/cross-checks.ts';
import type { FigureExplanation, FigureRef } from '../../../core/actions/elster/explain.ts';
import type { DocumentsResult } from '../../../core/presenters/belege.ts';
import type { SubmissionOverview, SubmissionTarget } from '../../../core/actions/elster/submission-overview.ts';
import type { YearHinweis } from '../../../core/actions/elster/hinweise.ts';
import type { Reply } from '../worker/reply.ts';

/** The Transaktionen page: the bookings plus, for a business entity, the project of each. */
export interface TransaktionenData {
    data: EnrichedTxData;
    /** Null for a privat entity, or when the project view failed (an extra that must not hide the bookings). */
    projekte: ProjektAnsicht | null;
    /** Why `projekte` is null for a business entity, for the log; undefined otherwise. */
    projekteFehler?: string;
}

/** The four tax reports the Steuer page shows; the last three are null when they don't apply. */
export interface SteuerData {
    euer: EuerData;
    uste: UsteAggregate | null;
    gewst: GewstReport | null;
    fest: FeststellungReport | null;
}

/** The Steuererklärung page: the plan and the machine cross-checks derived from the same aggregate. */
export interface SteuererklaerungData {
    plan: TaxReturnPlan;
    checks: CrossCheckResult[];
}

/** The Absenden section: the per-form filing state plus what to clear before filing. */
export interface AbsendenData {
    overview: SubmissionOverview;
    warnings: string[];
    hinweise: YearHinweis[];
}

/** The worker's whole API, exposed through Comlink. Every read is a plain function of its arguments. */
export interface ReadApi {
    home(entity: EntityModel, year: number): Promise<Reply<HomeModel>>;
    freiVerfuegbar(entity: EntityModel, year: number): Promise<Reply<FreiVerfuegbarModel>>;
    auswertungen(entity: EntityModel, year: number): Promise<Reply<AuswertungenData>>;
    transaktionen(entity: EntityModel, year: number): Promise<Reply<TransaktionenData>>;
    steuer(entity: EntityModel, year: number): Promise<Reply<SteuerData>>;
    steuererklaerung(entity: EntityModel, year: number): Promise<Reply<SteuererklaerungData>>;
    absenden(entity: EntityModel, year: number, targets: SubmissionTarget[]): Promise<Reply<AbsendenData>>;
    figureExplanation(entity: EntityModel, year: number, ref: FigureRef | string): Promise<Reply<FigureExplanation>>;
    euerCategories(entity: EntityModel, year: number): Promise<Reply<string[]>>;
    enrichedTransactions(entity: EntityModel, year: number): Promise<Reply<EnrichedTxData>>;
    documents(entity: EntityModel, year: number): Promise<Reply<DocumentsResult>>;
    /** Drop the worker session's memos after a write on the main thread (see PresenterSession.invalidate). */
    invalidate(entityId?: string, year?: number): Promise<void>;
    /** Rebuild one entity's DMS provider after a DMS switch in the settings. */
    reloadDms(entityId: string): Promise<void>;
    ping(): Promise<'pong'>;
}
