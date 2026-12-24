/**
 * The person's calendar day, YYYY-MM-DD. Not UTC's: right after local midnight `toISOString()` is
 * still yesterday, and an entry started at 00:30 belongs to that day.
 */
export function localDay(at: Date | string = new Date()): string {
    const d = typeof at === 'string' ? new Date(at) : at;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
