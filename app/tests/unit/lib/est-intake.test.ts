import { describe, it, expect } from '@gjsify/unit';
import { rmSync } from 'node:fs';
import { applyProposal } from '../../../src/core/actions/elster/est-intake-topics.ts';
import { resolveEntityEst } from '../../../src/core/config/index.ts';
import { EstConfigRawSchema } from '../../../src/core/config/schema/est.ts';
import {
    deriveEntlastungAlleinerziehende,
    entlastungFragen,
    deriveKinderbetreuung,
    deriveHaushalt,
    deriveLohnersatz,
    frageAktiv,
    aktiveFragen,
} from '../../../src/core/elster/est-intake.ts';
import {
    intakeTopics,
    intakeTopic,
    describeIntakeTopics,
    buildProposal,
} from '../../../src/core/elster/est-intake-topics.ts';
import { writeManifestFixture } from '../../helpers/manifest-fixture.ts';

// The deterministic heart of the Steuer-Wizard: plain-language answers → §24b config (monate/weitere
// Kinder) with the eligibility branching. Pure — the GUI/AI adapters render entlastungFragen() and call this.
export default async () => {
    await describe('ESt-Intake — §24b deriveEntlastungAlleinerziehende', async () => {
        await it('0 Monate wenn nicht alleinerziehend', async () => {
            expect(deriveEntlastungAlleinerziehende({ alleinstehendMitKind: false }, 2025).monate).toBe(0);
        });

        await it('0 Monate (+ Hinweis) wenn eine andere volljährige Person im Haushalt wohnt', async () => {
            const d = deriveEntlastungAlleinerziehende({
                alleinstehendMitKind: true,
                von: '2025-01',
                andererVolljaehrigerImHaushalt: true,
            }, 2025);
            expect(d.monate).toBe(0);
            expect(d.hinweise.some((h) => h.includes('alleinstehend'))).toBe(true);
        });

        await it('leitet 2 Monate aus „ab November" ab (Nov–Dez) + trägt das Kind durch', async () => {
            const d = deriveEntlastungAlleinerziehende({
                alleinstehendMitKind: true,
                von: '2025-11',
                kindIdnr: '11122233344',
            }, 2025);
            expect(d.monate).toBe(2);
            expect(d.kind_idnr).toBe('11122233344');
        });

        await it('ganzjährig (keine Monatsgrenzen) → 12', async () => {
            expect(deriveEntlastungAlleinerziehende({ alleinstehendMitKind: true }, 2025).monate).toBe(12);
        });

        await it('ein einzelner Monat (von = bis)', async () => {
            expect(
                deriveEntlastungAlleinerziehende({ alleinstehendMitKind: true, von: '2025-08', bis: '2025-08' }, 2025).monate,
            ).toBe(1);
        });

        await it('eine Trennung aus einem früheren Jahr deckt das ganze Jahr ab', async () => {
            const relief = (von: string, bis?: string) =>
                deriveEntlastungAlleinerziehende({ alleinstehendMitKind: true, von, bis }, 2025).monate;
            expect(relief('2023-11')).toBe(12);
            expect(relief('2023-11', '2025-04')).toBe(4);
            expect(relief('2023-02', '2024-10')).toBe(0);
            expect(relief('2026-01')).toBe(0);
            expect(relief('2025-06', '2025-03')).toBe(4);
        });

        await it('weist einen unlesbaren Monat ab, statt ihn zu raten', async () => {
            expect(() =>
                deriveEntlastungAlleinerziehende({ alleinstehendMitKind: true, von: 'November' }, 2025),
            ).toThrow('November');
        });

        await it('reicht weitere_kinder durch (ganze Zahl, nie negativ)', async () => {
            expect(deriveEntlastungAlleinerziehende({ alleinstehendMitKind: true, weitereKinder: 2 }, 2025).weitere_kinder).toBe(2);
            expect(deriveEntlastungAlleinerziehende({ alleinstehendMitKind: true, weitereKinder: -3 }, 2025).weitere_kinder).toBe(0);
        });

        await it('exponiert die Frageliste für GUI/AI (mit Verzweigung)', async () => {
            expect(entlastungFragen()[0].id).toBe('alleinstehendMitKind');
            expect(entlastungFragen().some((q) => q.wennId === 'alleinstehendMitKind')).toBe(true);
        });
    });

    await describe('ESt-Intake — Kinderbetreuung deriveKinderbetreuung (Aufteilung getrennter Eltern)', async () => {
        await it('kein Eintrag ohne Kosten', async () => {
            expect(deriveKinderbetreuung({ hatKosten: false, abzug: 'ich' }).eintrag).toBe(null);
        });

        await it('kein Eintrag, wenn das Kind nicht im Haushalt war (+ Hinweis §10 Nr. 5)', async () => {
            const d = deriveKinderbetreuung({ hatKosten: true, betragGesamt: 1434, kindImHaushalt: false, abzug: 'ich' });
            expect(d.eintrag).toBe(null);
            expect(d.hinweise.some((h) => h.includes('household'))).toBe(true);
        });

        await it('„nur der andere Elternteil" → 0 (Doppelabzug-Guard)', async () => {
            const d = deriveKinderbetreuung({ hatKosten: true, betragGesamt: 1434, abzug: 'anderer' });
            expect(d.eintrag).toBe(null);
            expect(d.hinweise.some((h) => h.includes('double deduction'))).toBe(true);
        });

        await it('„nur ich" → voller Betrag als von_mir', async () => {
            const d = deriveKinderbetreuung({ hatKosten: true, betragGesamt: 1434, abzug: 'ich', dienstleister: 'Kita' });
            expect(d.eintrag?.von_mir).toBe(1434);
            expect(d.eintrag?.betrag).toBe(1434);
            expect(d.eintrag?.bezeichnung).toContain('Kita');
        });

        await it('„hälftig" → der halbe Betrag als von_mir', async () => {
            const d = deriveKinderbetreuung({ hatKosten: true, betragGesamt: 1434, abzug: 'haelftig' });
            expect(d.eintrag?.von_mir).toBe(717);
            expect(d.eintrag?.betrag).toBe(1434);
        });
    });

    // The shared separation timeline: ONE set of answers → KBK Haushalt block (TT.MM-TT.MM) AND §24b months.
    await describe('ESt-Intake — Haushalts-/Trennungs-Zeitachse deriveHaushalt', async () => {
        await it('keine Trennung → ganzjährig gemeinsam, 0 §24b-Monate', async () => {
            const d = deriveHaushalt({ getrenntGelebt: false }, 2025);
            expect(d.alleinstehend_monate).toBe(0);
            expect(d.haushalt?.gemeinsam_zeitraum).toBe('01.01-31.12');
            expect(d.haushalt?.gemeinsam_kind_zeitraum).toBe('01.01-31.12');
            expect(d.haushalt?.getrennt_zeitraum).toBe(undefined);
        });

        await it('Trennung ab November, Kind bei mir → getrennt + gemeinsam + kind_bei_mir + 2 §24b-Monate', async () => {
            const d = deriveHaushalt({ getrenntGelebt: true, getrenntAb: '2025-11', kindBeiWem: 'ich' }, 2025);
            expect(d.haushalt?.gemeinsam_zeitraum).toBe('01.01-31.10');
            expect(d.haushalt?.getrennt_zeitraum).toBe('01.11-31.12');
            expect(d.haushalt?.kind_bei_mir_zeitraum).toBe('01.11-31.12');
            expect(d.alleinstehend_monate).toBe(2);
            expect(d.alleinstehend_von).toBe('2025-11');
            expect(d.alleinstehend_bis).toBe(undefined);
        });

        await it('Kind beim anderen Elternteil → kind_beim_anderen + 0 §24b-Monate', async () => {
            const d = deriveHaushalt({ getrenntGelebt: true, getrenntAb: '2025-11', kindBeiWem: 'anderer' }, 2025);
            expect(d.haushalt?.kind_beim_anderen_zeitraum).toBe('01.11-31.12');
            expect(d.haushalt?.kind_bei_mir_zeitraum).toBe(undefined);
            expect(d.alleinstehend_monate).toBe(0);
        });

        await it('ganzjährig getrennt (Kind bei mir) → 12 §24b-Monate, kein gemeinsam-Zeitraum', async () => {
            const d = deriveHaushalt({ getrenntGelebt: true, kindBeiWem: 'ich' }, 2025);
            expect(d.haushalt?.getrennt_zeitraum).toBe('01.01-31.12');
            expect(d.haushalt?.gemeinsam_zeitraum).toBe(undefined);
            expect(d.alleinstehend_monate).toBe(12);
        });

        await it('unterjährig wieder zusammengezogen (Trennung Jan–Juni) → gemeinsam ab Juli', async () => {
            const d = deriveHaushalt({ getrenntGelebt: true, getrenntBis: '2025-06', kindBeiWem: 'ich' }, 2025);
            expect(d.haushalt?.getrennt_zeitraum).toBe('01.01-30.06');
            expect(d.haushalt?.gemeinsam_zeitraum).toBe('01.07-31.12');
            expect(d.alleinstehend_monate).toBe(6);
            expect(d.alleinstehend_bis).toBe('2025-06');
        });

        await it('Monatsende ist schaltjahr-genau (Februar 2024 → 29., 2025 → 28.)', async () => {
            expect(deriveHaushalt({ getrenntGelebt: true, getrenntBis: '2024-02' }, 2024).haushalt?.getrennt_zeitraum).toBe(
                '01.01-29.02',
            );
            expect(deriveHaushalt({ getrenntGelebt: true, getrenntBis: '2025-02' }, 2025).haushalt?.getrennt_zeitraum).toBe(
                '01.01-28.02',
            );
        });
    });

    // §32b Lohnersatz: netto (erhalten − zurückgezahlt), Abflussprinzip; a negative netto is allowed.
    await describe('ESt-Intake — §32b Lohnersatz deriveLohnersatz', async () => {
        await it('keine Leistungen → 0 (kein Progressionsvorbehalt)', async () => {
            const d = deriveLohnersatz({ hatLohnersatz: false });
            expect(d.netto).toBe(0);
            expect(d.hinweise.some((h) => h.includes('no Progressionsvorbehalt'))).toBe(true);
        });

        await it('nur erhalten → positives Netto (erhöht den Steuersatz)', async () => {
            const d = deriveLohnersatz({ hatLohnersatz: true, erhalten: 8400 });
            expect(d.netto).toBe(8400);
            expect(d.zurueckgezahlt).toBe(0);
        });

        await it('nur zurückgezahlt (Elterngeld aus Vorjahr) → negatives Netto', async () => {
            const d = deriveLohnersatz({ hatLohnersatz: true, zurueckgezahlt: 538.53, art: 'Elterngeld' });
            expect(d.erhalten).toBe(0);
            expect(d.netto).toBe(-538.53);
            expect(d.hinweise.some((h) => h.includes('negative Progressionsvorbehalt'))).toBe(true);
        });

        await it('erhalten und zurückgezahlt → Differenz', async () => {
            const d = deriveLohnersatz({ hatLohnersatz: true, erhalten: 2000, zurueckgezahlt: 1200 });
            expect(d.netto).toBe(800);
        });

        await it('klemmt negative Eingaben auf 0 (Richtung steckt in den zwei Feldern)', async () => {
            const d = deriveLohnersatz({ hatLohnersatz: true, erhalten: -100, zurueckgezahlt: -50 });
            expect(d.erhalten).toBe(0);
            expect(d.zurueckgezahlt).toBe(0);
            expect(d.netto).toBe(0);
        });
    });

    // The branching helpers (wennId/wennWert) — the GUI wizard AND the AI copilot decide through them
    // which question is shown/asked next. The branching logic lives in ONE place.
    await describe('ESt-Intake — frageAktiv / aktiveFragen (Verzweigung)', async () => {
        await it('ungated Frage ist immer aktiv', async () => {
            expect(frageAktiv({ id: 'x', frage: '?', typ: 'boolean' }, {})).toBe(true);
        });

        await it('gated Frage nur bei passender Vorantwort', async () => {
            const q = { id: 'von', frage: '?', typ: 'monat' as const, wennId: 'a', wennWert: true };
            expect(frageAktiv(q, { a: true })).toBe(true);
            expect(frageAktiv(q, { a: false })).toBe(false);
            expect(frageAktiv(q, {})).toBe(false);
        });

        await it('aktiveFragen filtert §24b: „nein" → nur die erste Frage, „ja" → alle', async () => {
            expect(aktiveFragen(entlastungFragen(), { alleinstehendMitKind: false })).toHaveLength(1);
            expect(aktiveFragen(entlastungFragen(), { alleinstehendMitKind: true }).length).toBe(
                entlastungFragen().length,
            );
        });
    });

    // The uniform topic registry: ONE interface over the four derive/apply pairs (GUI + AI copilot).
    await describe('ESt-Intake — Topic-Registry intakeTopics()', async () => {
        await it('enthält die vier Themen mit stabilen ids', async () => {
            // @gjsify/unit toEqual = `==` (reference comparison) → check arrays via the joined string.
            expect(intakeTopics()
                .map((t) => t.id)
                .join(',')).toBe('entlastung,kinderbetreuung,haushalt,lohnersatz');
        });

        await it('markiert die per-Kind-Themen (proKind) korrekt', async () => {
            expect(intakeTopic('kinderbetreuung')?.proKind).toBe(true);
            expect(intakeTopic('haushalt')?.proKind).toBe(true);
            expect(intakeTopic('entlastung')?.proKind).toBe(false);
            expect(intakeTopic('lohnersatz')?.proKind).toBe(false);
        });

        await it('jede vorschau() liefert eine Ergebnis-Zeile + Hinweise (reine Ableitung, kein Write)', async () => {
            const ctx = { year: 2025, est: undefined };
            const v = intakeTopic('lohnersatz')!.vorschau({ hatLohnersatz: true, zurueckgezahlt: 538.53 }, ctx);
            expect(v.ergebnis).toBe('net -538.53 €');
            expect(v.hinweise.length).toBeGreaterThan(0);
        });

        await it('vorschau der Haushalts-Zeitachse nutzt das Jahr aus dem Kontext', async () => {
            const v = intakeTopic('haushalt')!.vorschau(
                { getrenntGelebt: true, getrenntAb: '2025-11', kindBeiWem: 'ich' },
                { year: 2025, kindIdnr: '11122233344', est: undefined },
            );
            expect(v.ergebnis).toBe('§24b: 2 months as a single parent');
        });

        await it('§24b-vorschau rechnet den Entlastungsbetrag (2/12 von 4.260 €)', async () => {
            const v = intakeTopic('entlastung')!.vorschau(
                { alleinstehendMitKind: true, von: '2025-11', kindIdnr: '11122233344' },
                { year: 2025, est: undefined },
            );
            expect(v.ergebnis).toBe('2 months → 710 €');
        });

        await it('§24b-vorschau behält die weiteren Kinder, die schon eingetragen sind', async () => {
            const est = EstConfigRawSchema.parse({
                person: { name: 'Max Mustermann' },
                jahre: [
                    {
                        jahr: 2025,
                        bruttoarbeitslohn: 0,
                        entlastung_alleinerziehende: { monate: 12, weitere_kinder: 2 },
                    },
                ],
            });
            const answers = { alleinstehendMitKind: true, von: '2025-01', kindIdnr: '11122233344' };
            const v = intakeTopic('entlastung')!.vorschau(answers, { year: 2025, est });
            expect(v.ergebnis).toBe('12 months → 4740 €');
        });

        await it('apply_proposal: ein Jahr ohne Eintrag wird abgelehnt, statt mit 0 € Lohn angelegt', async () => {
            const { dir, path } = writeManifestFixture({
                entities: [
                    {
                        id: 'privat',
                        kind: 'privat',
                        est: { person: { name: 'Max' }, jahre: [{ jahr: 2025, bruttoarbeitslohn: 100 }] },
                    },
                ],
            });
            const before = process.env.STEUER_WORKSPACE;
            process.env.STEUER_WORKSPACE = path;
            try {
                const answers = { hatLohnersatz: true, erhalten: 640, zurueckgezahlt: 0 };
                const proposal = { topicId: 'lohnersatz', answers };
                expect(() => applyProposal(proposal, { entityId: 'privat', year: 2026 })).toThrow('2026');
                expect(applyProposal(proposal, { entityId: 'privat', year: 2025 }).ergebnis).toBe('net 640 €');
                const { jahre } = resolveEntityEst('privat')!;
                expect(jahre.map((j) => [j.jahr, j.bruttoarbeitslohn, j.lohnersatz?.erhalten])).toStrictEqual([
                    [2025, 100, 640],
                ]);
            } finally {
                if (before === undefined) delete process.env.STEUER_WORKSPACE;
                else process.env.STEUER_WORKSPACE = before;
                rmSync(dir, { recursive: true, force: true });
            }
        });

        await it('describeIntakeTopics nennt Themen + Frage-ids (für den KI-Assistenten)', async () => {
            const d = describeIntakeTopics();
            expect(d.includes('entlastung')).toBe(true);
            expect(d.includes('alleinstehendMitKind')).toBe(true);
            expect(d.includes('lohnersatz')).toBe(true);
            expect(d.includes('kindIdnr nötig')).toBe(true); // proKind marker
        });

        await it('buildProposal baut einen serialisierbaren Vorschlag (reine Vorschau, kein Write)', async () => {
            const p = buildProposal(
                'lohnersatz',
                { hatLohnersatz: true, zurueckgezahlt: 538.53 },
                { year: 2025, est: undefined },
            );
            expect(p?.topicId).toBe('lohnersatz');
            expect(p?.vorschau.ergebnis).toBe('net -538.53 €');
            expect(buildProposal('unbekannt', {}, { year: 2025, est: undefined })).toBe(null);
        });
    });
};
