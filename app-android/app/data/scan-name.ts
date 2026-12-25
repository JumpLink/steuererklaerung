/** `2026-12-25 12-27-36`, in local time; a file name takes no colons. The desktop names its scans alike. */
export function timestamp(date: Date): string {
    const two = (value: number): string => String(value).padStart(2, '0');
    const day = [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join('-');
    return `${day} ${[date.getHours(), date.getMinutes(), date.getSeconds()].map(two).join('-')}`;
}
