/**
 * What a settings group needs from the view that holds it: to store a change and to report. The view implements it,
 * so the groups stay free of it.
 */
export interface SettingsHost {
    /** True while programmatically populating rows — suppresses the notify/apply-driven persist. */
    isFilling(): boolean;
    /** Surface a message in the save banner (never crashes). */
    banner(message: string): void;
    /**
     * Run a config write with the shared success/error contract: on success clear the banner, drop the
     * EÜR aggregate cache (est/elster writes only) so the tax views recompute, and toast; on any error
     * surface it in the banner and keep running.
     *
     * The write may be a PROMISE — a write that goes through the command layer is async — so the
     * outcome (the banner, the toast) is reported when it settles, not when it is called. The return
     * value of the write is ignored either way (the banner carries the message).
     *
     * `reload` builds the per-entity groups anew once the write is done. For a section whose rows
     * SUMMARISE stored data (how many rules, which ones) rather than mirroring one field: rows left as
     * they are would show the old list, and the next edit would write that old list back.
     */
    saveWith(fn: () => unknown, opts?: { clearCache?: boolean; reload?: boolean }): void;
}
