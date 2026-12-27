/** What the settings page shows: the settings of the person, of the open entity and of the app. */

import { configuredBackupRoot } from '../actions/backup.ts';
import { loadClassificationRules, type ClassificationRules } from '../actions/classification-rules.ts';
import { loadDokumentRegeln } from '../actions/dokumentregeln.ts';
import { mailEingangStatus, type MailEingangStatus } from '../actions/mail-eingang.ts';
import { isAssistantEnabled } from '../config/assistant-preference.ts';
import { demoAvailable, isDemoMode } from '../config/demo.ts';
import {
    loadEntityDms,
    loadEntityInvoicing,
    loadMailEingang,
    loadManifest,
    manifestRevision,
    resolveEntity,
    type ElsterConfig,
    type EntityDmsView,
    type EntityInvoicingView,
    type EstConfig,
} from '../config/index.ts';
import type { MailEingangConfig } from '../config/schema/mail-eingang.ts';
import { loadUserSettings } from '../config/user-settings.ts';
import type { DokumentRegel } from '../dokumentregeln/regeln.ts';
import { hasStoredMailEingangPassword } from '../mail/mail-eingang-secret.ts';

/** The settings of the person that need no manifest: in the demo and on a first run there may be none. */
export interface GeneralSettings {
    demo: boolean;
    demoAvailable: boolean;
    assistantEnabled: boolean;
}

export function loadGeneralSettings(): GeneralSettings {
    return { demo: isDemoMode(), demoAvailable: demoAvailable(), assistantEnabled: isAssistantEnabled() };
}

export interface BackupSettings {
    folder: string;
    keep: number;
    lastAt: string | null;
    lastPath: string | null;
}

export function loadBackupSettings(): BackupSettings {
    const settings = loadUserSettings();
    const { keep, lastAt, lastPath } = settings.backup;
    return { folder: configuredBackupRoot(settings), keep, lastAt: lastAt ?? null, lastPath: lastPath ?? null };
}

/** The mail folder receipts are fetched from. The password itself never leaves the keyring. */
export interface MailboxSettings {
    account: MailEingangConfig | null;
    passwordStored: boolean;
    lastFetch: MailEingangStatus['letzterAbruf'];
}

export function loadMailboxSettings(entityId: string): MailboxSettings {
    const passwordStored = hasStoredMailEingangPassword(entityId);
    return {
        account: loadMailEingang(entityId),
        passwordStored,
        lastFetch: mailEingangStatus(entityId, passwordStored).letzterAbruf,
    };
}

/**
 * The tax sections of an entity as they are stored now, with the state of the file they come from. The
 * window keeps an entity from its start, so it takes these over once something was changed.
 */
export interface StoredEntityConfig {
    revision: string | null;
    elster?: ElsterConfig;
    est?: EstConfig;
}

export function loadStoredEntityConfig(entityId: string): StoredEntityConfig {
    // First the state, then the content: a change in between is noticed, not overlooked.
    const revision = manifestRevision();
    const { elster, est } = resolveEntity(loadManifest(), entityId);
    return { revision, elster, est };
}

/** The settings that belong to one entity. */
export interface EntitySettings {
    config: StoredEntityConfig;
    dms: EntityDmsView;
    invoicing: EntityInvoicingView;
    rules: ClassificationRules;
    documentRules: DokumentRegel[];
}

export function loadEntitySettings(entityId: string): EntitySettings {
    return {
        config: loadStoredEntityConfig(entityId),
        dms: loadEntityDms(entityId),
        invoicing: loadEntityInvoicing(entityId),
        rules: loadClassificationRules(entityId),
        documentRules: loadDokumentRegeln(entityId),
    };
}
