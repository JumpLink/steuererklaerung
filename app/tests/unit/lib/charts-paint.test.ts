import { describe, it, expect } from '@gjsify/unit';
import { hexColor, paintChart, type ChartSurface } from '@steuererklaerung/charts';

const BLACK = { r: 0, g: 0, b: 0, a: 1 };

/** Notes what is drawn, in order. */
function recorder() {
    const calls: { what: keyof ChartSurface; args: unknown[] }[] = [];
    const note =
        (what: keyof ChartSurface) =>
        (...args: unknown[]) =>
            void calls.push({ what, args });
    const surface: ChartSurface = {
        strokeLine: note('strokeLine'),
        fillPolygon: note('fillPolygon'),
        fillRect: note('fillRect'),
        fillText: note('fillText'),
    };
    return { surface, calls, of: (what: keyof ChartSurface) => calls.filter((call) => call.what === what) };
}

export default async () => {
    await describe('hexColor', async () => {
        await it('reads both lengths, with or without the hash', async () => {
            expect(hexColor('#ff0000')).toStrictEqual({ r: 1, g: 0, b: 0, a: 1 });
            expect(hexColor('0f0', 0.5)).toStrictEqual({ r: 0, g: 1, b: 0, a: 0.5 });
        });
        await it('answers the accent blue for anything else', async () => {
            expect(hexColor('red').b).toBeCloseTo(0.894, 3);
            expect(hexColor('#12345').b).toBeCloseTo(0.894, 3);
        });
    });

    await describe('paintChart', async () => {
        const size = { width: 300, height: 190 };

        await it('draws a bar per value and a label per group, over the grid', async () => {
            const { surface, calls, of } = recorder();
            const series = [
                { values: [100, 50], color: '#ff0000' },
                { values: [20, 80], color: '#0000ff' },
            ];
            paintChart(surface, { type: 'bars', labels: ['Jan', 'Feb'], series }, size, BLACK);
            expect(of('fillRect').length).toBe(4);
            expect(of('fillText').map((call) => call.args[0])).toStrictEqual(['Jan', 'Feb']);
            expect(calls[0].what).toBe('strokeLine');
            const colors = of('fillRect').map((call) => (call.args[4] as { r: number }).r);
            expect(colors.filter((red) => red === 1).length).toBe(2);
        });

        await it('fills an area down to the floor, and a sparkline not at all', async () => {
            const area = recorder();
            paintChart(area.surface, { type: 'area', values: [1, 5, 3], color: '#00ff00' }, size, BLACK);
            const filled = area.of('fillPolygon')[0].args[0] as { x: number; y: number }[];
            expect(filled.length).toBe(5);
            expect(filled.slice(3).map((point) => point.y)).toStrictEqual([190, 190]);
            const spark = recorder();
            paintChart(spark.surface, { type: 'sparkline', values: [1, 5, 3], color: '#00ff00' }, size, BLACK);
            expect(spark.calls.map((call) => call.what)).toStrictEqual(['strokeLine']);
        });

        await it('draws nothing without values or without room', async () => {
            const { surface, calls } = recorder();
            paintChart(surface, { type: 'area', values: [], color: '#00ff00' }, size, BLACK);
            paintChart(surface, { type: 'area', values: [1, 2], color: '#00ff00' }, { width: 0, height: 34 }, BLACK);
            expect(calls.length).toBe(0);
        });
    });
};
