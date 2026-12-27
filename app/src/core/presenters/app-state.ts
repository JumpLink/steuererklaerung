/**
 * What the window has to know about this installation, whichever entity is open: whether anything is set up,
 * whose data it shows, whether the assistant may run, and what this device is among the others.
 *
 * The entities and their years are {@link loadWorkspace}: that asks the books, and this does not.
 */

import { isFirstRun } from '../actions/entities.ts';
import { setupGaps, shouldShowSetupBanner, type SetupGap } from '../actions/setup-gaps.ts';
import { aiJobsOffered } from '../config/ai-engine.ts';
import { demoAvailable, isDemoMode } from '../config/demo.ts';
import { readApp } from '../config/accessors.ts';
import { getManifestPath, isAssistantEnabled, loadManifest, manifestRevision, type Manifest } from '../config/index.ts';
import { loadUserSettings, shouldShowWelcome } from '../config/user-settings.ts';
import { defaultManifestPath } from '../paths.ts';
import { mayChangeBooks } from '../vault/state.ts';
import { loadWorkspaceModel, type WorkspaceModel } from './workspace.ts';

export interface AppFacts {
    /** Changes with every write of the manifest; null without one. */
    revision: string | null;
    /** There is no manifest yet. */
    firstRun: boolean;
    demo: boolean;
    /** This installation has sample data to show. */
    demoAvailable: boolean;
    assistant: {
        /** The person said yes, and this version offers it. */
        enabled: boolean;
        /** What the person answered, also in a version that does not offer it. */
        answer: boolean;
        /** It may read a document for the person; without that no such button is shown. */
        jobs: boolean;
    };
    /** Technical terms are explained. */
    lernmodus: boolean;
    welcome: {
        /** A new person, who has not seen it. */
        due: boolean;
        completed: boolean;
        deferred: boolean;
    };
    setup: { gaps: SetupGap[]; banner: boolean };
    /** The entities whose mailbox is asked when the app starts. */
    mailOnStart: string[];
    /** The books are changed on this device. False too when its role cannot be read. */
    changesBooks: boolean;
    /** Where the person's own configuration belongs. */
    ownManifestPath: string;
    /** The page an entity was left on, for a system that has no settings of its own for that. */
    lastSections: Record<string, string>;
}

/** The manifest, or null when there is none or it cannot be read: loading the workspace says why. */
function manifestOrNull(): Manifest | null {
    try {
        return isFirstRun() ? null : loadManifest();
    } catch {
        return null;
    }
}

function changesBooks(): boolean {
    try {
        return mayChangeBooks();
    } catch {
        return false;
    }
}

export function loadAppFacts(): AppFacts {
    const manifest = manifestOrNull();
    const settings = loadUserSettings();
    const demo = isDemoMode();
    // The demo is complete as shipped.
    const gaps = demo ? [] : setupGaps(manifest?.entities ?? null);
    return {
        revision: manifestRevision(),
        firstRun: isFirstRun(),
        demo,
        demoAvailable: demoAvailable(),
        assistant: { enabled: isAssistantEnabled(), answer: settings.aiAssistant ?? false, jobs: aiJobsOffered() },
        lernmodus: manifest !== null && readApp(manifest).lernmodus,
        welcome: {
            due: !demo && shouldShowWelcome(settings),
            completed: settings.welcomeCompleted,
            deferred: settings.welcomeDeferred ?? false,
        },
        setup: { gaps, banner: !demo && shouldShowSetupBanner(settings, gaps) },
        mailOnStart: (manifest?.entities ?? []).filter((e) => e.dms?.mailEingang?.onStart).map((e) => e.id),
        changesBooks: changesBooks(),
        ownManifestPath: demo ? defaultManifestPath() : getManifestPath(),
        lastSections: settings.lastSections ?? {},
    };
}

/** The entities with their years, and the state of the manifest they were read from. */
export interface LoadedWorkspace {
    revision: string | null;
    workspace: WorkspaceModel;
}

export function loadWorkspace(): LoadedWorkspace {
    // First: a write in between makes the pages be built once more, not once too few.
    const revision = manifestRevision();
    return { revision, workspace: loadWorkspaceModel() };
}
