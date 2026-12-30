/** What the pages get that no presenter answers in one piece. */

import type { EnrichedTxData } from '../../../core/presenters/buchungen.ts';
import type { ProjektAnsicht } from '../../../core/presenters/projekt.ts';
import type { EuerData } from '../../../core/presenters/steuer.ts';
import type { UsteAggregate } from '../../../core/elster/uste-aggregate.ts';
import type { GewstReport } from '../../../core/actions/elster/gewst.ts';
import type { FeststellungReport } from '../../../core/actions/elster/feststellung.ts';
import type { TaxReturnPlan } from '../../../core/actions/elster/wizard.ts';
import type { CrossCheckResult } from '../../../core/actions/elster/cross-checks.ts';
import type { SubmissionOverview } from '../../../core/actions/elster/submission-overview.ts';
import type { YearHinweis } from '../../../core/actions/elster/hinweise.ts';
import type { FilingEventItem } from '../../../core/actions/filing-events.ts';
import type { OpenItem } from '../../../core/actions/fristen.ts';
import type { SteuerTermin } from '../../../core/elster/steuertermine.ts';
import type { OffeneSteuerzahlung } from '../../../core/elster/steuerzahlungen.ts';
import type { TaxOfficeMessageView } from '../../../core/actions/tax-office-messages.ts';
import type { SendingDevice } from '../../../core/presenters/absenden.ts';
import type {
    BackupSettings,
    EntitySettings,
    GeneralSettings,
    MailboxSettings,
} from '../../../core/presenters/einstellungen.ts';
import type { AppSettings } from '../../../core/config/schema/app-settings.ts';
import type { AppFacts } from '../../../core/presenters/app-state.ts';
import type { SyncStatus } from '../../../core/vault/manage.ts';
import type { Reply } from '../worker/reply.ts';

/** What the window knows whichever entity is open. */
export interface AppState extends AppFacts {
    /** This device among the paired ones, or why its role cannot be read. */
    device: Reply<SyncStatus>;
}

/** The Transaktionen page: the bookings plus, for a business entity, the project of each. */
export interface TransaktionenData {
    data: EnrichedTxData;
    /** Null for a privat entity, or when the project view failed (an extra that must not hide the bookings). */
    projekte: ProjektAnsicht | null;
    /** The projects a booking may be assigned to. */
    projektAuswahl: { id: string; name: string }[];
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
    /** There is an ERiC for the processor of this device, installed or not. */
    ericSupported: boolean;
    /** Null when this device sends itself. */
    sender: SendingDevice | null;
    warnings: string[];
    hinweise: YearHinweis[];
}

/** The Fristen page: every part with its rows, or with why it has none. */
export interface FristenData {
    letters: Reply<FilingEventItem[]>;
    openItems: Reply<OpenItem[]>;
    dates: Reply<SteuerTermin[]>;
    payments: Reply<OffeneSteuerzahlung[]>;
    messages: Reply<TaxOfficeMessageView[]>;
}

/** The settings page. Without a manifest only the settings of the person are there. */
export interface SettingsData {
    general: GeneralSettings;
    backup: BackupSettings;
    app: Reply<AppSettings>;
    entity: Reply<EntitySettings>;
    /** Null with Paperless, which fetches from the mailbox itself. */
    mailbox: Reply<MailboxSettings> | null;
}

/** The forms that have a check sheet; the USt-VA has none. */
export type PruefblattForm = 'est' | 'euer' | 'uste' | 'gewst' | 'feststellung';
