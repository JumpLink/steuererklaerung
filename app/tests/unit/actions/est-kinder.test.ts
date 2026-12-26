import { rmSync } from 'node:fs';
import { describe, it, expect } from '@gjsify/unit';
import { kindKey, removeKind, upsertKind, type EstKind } from '../../../src/core/actions/est-kinder.ts';
import { writeManifestFixture } from '../../helpers/manifest-fixture.ts';

const kind = (vorname: string, geburtsdatum: string): EstKind =>
    ({ vorname, geburtsdatum, kindschaftsverhaeltnis: '1' }) as EstKind;

export default async () => {
    await describe('kindKey', async () => {
        await it('identifies by IdNr when there is one', async () => {
            // The tax office identifies a child by its IdNr; so should we, rather than by a random
            // id that means nothing to anyone reading the manifest.
            expect(kindKey({ idnr: '12345678901', vorname: 'Mia', geburtsdatum: '2016-04-02' })).toBe(
                'idnr:12345678901',
            );
        });

        await it('falls back to name and date of birth, which is what a fresh entry has', async () => {
            // The IdNr arrives by post and is often missing when the child is first entered. Without
            // this fallback the second edit would append a duplicate instead of updating.
            expect(kindKey({ vorname: 'Mia', geburtsdatum: '2016-04-02' })).toBe('name:mia|2016-04-02');
        });

        await it('ignores case and padding in the name, but never in the date', async () => {
            expect(kindKey({ vorname: '  MIA ', geburtsdatum: '2016-04-02' })).toBe('name:mia|2016-04-02');
            // Two children of the same name born on different days are two children.
            expect(kindKey({ vorname: 'Mia', geburtsdatum: '2018-04-02' })).not.toBe(
                kindKey({ vorname: 'Mia', geburtsdatum: '2016-04-02' }),
            );
        });

        await it('treats an IdNr-identified child as the same one after the name is corrected', async () => {
            const before = kindKey({ idnr: '12345678901', vorname: 'Mia', geburtsdatum: '2016-04-02' });
            const after = kindKey({ idnr: '12345678901', vorname: 'Mia-Sophie', geburtsdatum: '2016-04-02' });
            expect(after).toBe(before);
        });
    });

    await describe('the list of children in the manifest', async () => {
        await it('is written, and the number of children in the person block follows it', async () => {
            // Settings → Children could neither add nor remove a child: the number was written into
            // `veranlagung`, which is a word, and the write failed.
            const { dir, path } = writeManifestFixture({
                entities: [
                    {
                        id: 'privat',
                        name: 'Privat',
                        kind: 'privat',
                        est: {
                            entity_id: 'privat',
                            veranlagung: 'einzel',
                            person: { name: 'Max Mustermann', steuer_id: '12345678901' },
                        },
                    },
                ],
            });
            try {
                upsertKind('privat', kind('Mia', '2016-04-02'), path);
                const two = upsertKind('privat', kind('Noah', '2018-04-02'), path);
                expect(two.kinder.map((k) => k.vorname)).toStrictEqual(['Mia', 'Noah']);
                expect(two.person.kinder).toBe(2);
                expect(two.person.name).toBe('Max Mustermann');
                expect(two.veranlagung).toBe('einzel');

                const one = removeKind('privat', kindKey(kind('Mia', '2016-04-02')), path);
                expect(one.kinder.map((k) => k.vorname)).toStrictEqual(['Noah']);
                expect(one.person.kinder).toBe(1);
            } finally {
                rmSync(dir, { recursive: true, force: true });
            }
        });
    });
};
