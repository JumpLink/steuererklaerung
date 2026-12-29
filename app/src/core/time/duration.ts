/** How a tracked duration is written: as a clock, and in the hours of an invoice line. */

/** `3661` → `01:01:01`. The report format; seconds stay visible because entries are often short. */
export function formatDuration(seconds: number): string {
    const s = Math.max(0, Math.round(seconds));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(h)}:${pad(m)}:${pad(sec)}`;
}

/** The hours of a duration as people read them: `8,25`. */
export const formatHours = (hours: number): string => hours.toLocaleString('de-DE', { maximumFractionDigits: 2 });

/** Decimal hours, rounded to 2 places — the unit an invoice line is written in. */
export function toHours(seconds: number): number {
    return Math.round((seconds / 3600) * 100) / 100;
}
