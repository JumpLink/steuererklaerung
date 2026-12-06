/**
 * The build profile (`GJSIFY_PROFILE=development` / `gjsify build --profile development`) as app-core
 * needs it: which application id this build owns. The id names the settings and backup directories,
 * the keyring schemas and the notification group, so a development build never shares them with the
 * installed app. Pure, free of `gi://`, so Node tests it.
 *
 * A mirror of `@gjsify/adwaita-app`'s `profile.ts` on purpose: that barrel imports `gi://`, which
 * `core/` must not. Both read the same CLI define.
 */

declare const __GJSIFY_PROFILE__: string | undefined;
declare const __GJSIFY_APP_VERSION__: string | undefined;

export type BuildProfile = 'default' | 'development';

/** The id the default profile ships under. */
export const BASE_APP_ID = 'eu.jumplink.Steuererklaerung';

/** The profile this build was made for. A plain `tsc` or test run has no define: `default`. */
export const buildProfile: BuildProfile =
    typeof __GJSIFY_PROFILE__ !== 'undefined' && __GJSIFY_PROFILE__ === 'development' ? 'development' : 'default';

/** The version the CLI derived (git describe under development), if this is a CLI build. */
export const builtVersion: string | undefined =
    typeof __GJSIFY_APP_VERSION__ === 'undefined' ? undefined : __GJSIFY_APP_VERSION__;

/** `<id>.Devel` under development, `id` itself otherwise. */
export function appIdFor(profile: BuildProfile, id: string = BASE_APP_ID): string {
    return profile === 'development' && !id.endsWith('.Devel') ? `${id}.Devel` : id;
}

/** This build's application id. */
export const APP_ID_NOW = appIdFor(buildProfile);
