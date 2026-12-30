import { describe, it, expect } from '@gjsify/unit';
import { extractJsonCandidate, parseJsonLeniently } from '@steuererklaerung/shared';

export default async () => {
    await describe('extractJsonCandidate', async () => {
        await it('returns plain JSON unchanged', async () => {
            expect(extractJsonCandidate('{"a":1}')).toBe('{"a":1}');
        });
        await it('strips markdown fences', async () => {
            expect(extractJsonCandidate('```json\n{"a":1}\n```')).toBe('{"a":1}');
        });
        await it('slices JSON out of surrounding prose', async () => {
            expect(extractJsonCandidate('Sure! {"a":1} done')).toBe('{"a":1}');
        });
        await it('returns null when no object present', async () => {
            expect(extractJsonCandidate('no json here')).toBeNull();
        });
    });

    await describe('parseJsonLeniently', async () => {
        await it('parses strict JSON', async () => {
            expect(parseJsonLeniently('{"a":1}')).toStrictEqual({ a: 1 });
        });
        await it('repairs trailing commas', async () => {
            expect(parseJsonLeniently('{"a":1,}')).toStrictEqual({ a: 1 });
        });
        await it('returns undefined for empty/garbage input', async () => {
            expect(parseJsonLeniently('')).toBeUndefined();
        });
    });
};
