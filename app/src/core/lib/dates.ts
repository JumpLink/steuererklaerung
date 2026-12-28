const pad = (n: number): string => String(n).padStart(2, '0');

/**
 * The person's calendar day, YYYY-MM-DD. Not UTC's: right after local midnight `toISOString()` is
 * still yesterday, and an entry started at 00:30 belongs to that day.
 */
export function localDay(at: Date | string = new Date()): string {
    const d = typeof at === 'string' ? new Date(at) : at;
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The time on the person's clock, for a file name: HH-MM-SS. Not from GLib, which has only UTC on Android. */
export function localTimeForFile(at: Date = new Date()): string {
    return [at.getHours(), at.getMinutes(), at.getSeconds()].map(pad).join('-');
}
