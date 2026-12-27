/** §24b headline: Grundbetrag 4.260 € + 240 € je weiterem Kind, anteilig monate/12 (seit VZ 2023). */
export function entlastungBetrag(monate: number, weitereKinder: number): number {
    return Math.round(((4260 + 240 * weitereKinder) * monate) / 12);
}
