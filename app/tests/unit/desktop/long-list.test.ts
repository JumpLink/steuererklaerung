/** A long list is filled in portions: complete, in order, and never with what an earlier fill had left. */

import { describe, expect, it } from '@gjsify/unit';

import { LongList } from '../../../src/frontends/desktop/views/long-list.ts';

const numbers = (n: number, from = 0): number[] => Array.from({ length: n }, (_, i) => from + i);

async function until(done: () => boolean): Promise<void> {
    while (!done()) await new Promise((next) => setTimeout(next, 5));
}

export default async () => {
    await describe('LongList', async () => {
        await it('shows the first rows at once and the rest later, in order', async () => {
            const shown: number[] = [];
            new LongList().fill(
                numbers(500),
                (n) => n,
                (rows) => shown.push(...rows),
            );
            expect(shown.length > 0 && shown.length < 500).toBe(true);
            await until(() => shown.length >= 500);
            expect(shown).toStrictEqual(numbers(500));
        });

        await it('takes a turn of its own for rows that are slow to build', async () => {
            let portions = 0;
            let last = -1;
            const slow = (n: number): number => {
                const end = Date.now() + 5;
                while (Date.now() < end);
                return n;
            };
            new LongList().fill(numbers(35), slow, (rows) => {
                portions++;
                last = rows[rows.length - 1];
            });
            await until(() => last === 34);
            expect(portions > 2).toBe(true);
        });

        await it('drops the rest when it is filled again or stopped', async () => {
            const list = new LongList();
            const shown: number[] = [];
            const put = (rows: number[]): void => void shown.push(...rows);
            list.fill(numbers(500), (n) => n, put);
            shown.length = 0;
            list.fill(numbers(100, 1000), (n) => n, put);
            await until(() => shown.length >= 100);
            expect(shown).toStrictEqual(numbers(100, 1000));

            list.fill(numbers(500), (n) => n, put);
            list.stop();
            const built = shown.length;
            await new Promise((next) => setTimeout(next, 50));
            expect(shown.length).toBe(built);
        });
    });
};
