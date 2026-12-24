import { describe, expect, it } from '@gjsify/unit';

import { normalizeElsterConfig, periodLabel, withPeriod } from '../../../src/core/config/schema/elster.ts';
import { ElsterConfigRawSchema } from '../../../src/core/config/schema/elster.ts';

const config = (period: object) =>
    normalizeElsterConfig(ElsterConfigRawSchema.parse({ tax_number: '12/345/67890', period }));

export default async () => {
    await describe('withPeriod', async () => {
        // ERiC refuses a form whose namespace (`ustva/v<schema_version>`) and `<Jahr>` differ.
        await it('moves the schema version with the year', async () => {
            const c = withPeriod(config({ year: 2025, quarter: 1 }), { year: 2026, quarter: 1 });
            expect(c.period).toStrictEqual({ year: 2026, quarter: 1, month: undefined });
            expect(c.schema_version).toBe(2026);
        });

        await it('keeps the year of the settings when the call names none', async () => {
            const c = withPeriod(config({ year: 2025, quarter: 1 }), { quarter: 2 });
            expect(c.period.year).toBe(2025);
            expect(c.period.quarter).toBe(2);
            expect(c.schema_version).toBe(2025);
        });

        await it('lets a month replace the quarter of the settings, and a quarter the month', async () => {
            expect(periodLabel(withPeriod(config({ year: 2025, quarter: 1 }), { month: 5 }).period)).toBe('2025-05');
            expect(periodLabel(withPeriod(config({ year: 2025, month: 5 }), { quarter: 3 }).period)).toBe('2025-Q3');
        });

        await it('refuses a quarter together with a month', async () => {
            expect(() => withPeriod(config({ year: 2025, quarter: 1 }), { quarter: 2, month: 5 })).toThrow();
        });
    });
};
