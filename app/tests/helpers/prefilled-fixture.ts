/** Receipts as ELSTER hands them out, with invented people and amounts, and the answers around them. */

export const wageStatement = (
    over: { reason?: string; since?: string; taxClass?: string; employer?: string; gross?: string } = {},
): string => `<?xml version="1.0" encoding="UTF-8"?>
<VaSt_LStB xmlns="http://finkonsens.de/elster/elstervast/vastlstb/v202501" version="202501">
  <ArbGName>${over.employer ?? 'Beispiel GmbH &amp; Co. KG'}</ArbGName>
  <Eingangsdatum>20260114</Eingangsdatum>
  <Allgemein><IdNr>11111111111</IdNr><Name>Musterfrau</Name><Vorname>Erika</Vorname></Allgemein>
  <Dauer><Jahr>2025</Jahr><Anfang>0101</Anfang><Ende>3112</Ende></Dauer>
  <Besteuerungsmerkmal>
    <ELStAM><GueltigAb>${over.since ?? '0101'}</GueltigAb><Steuerklasse><Klasse>${over.taxClass ?? '1'}</Klasse></Steuerklasse></ELStAM>
  </Besteuerungsmerkmal>
  <Besteuerungsgrund>
    <BruttoArbLohn>${over.gross ?? '42000.50'}</BruttoArbLohn>
    <LSteuer>6100.00</LSteuer><Soli>0.00</Soli><ArbnKiSteuer>549.00</ArbnKiSteuer>
    <ArbgAnteilRenVers>3906.00</ArbgAnteilRenVers><ArbnAnteilRenVers>3906.00</ArbnAnteilRenVers>
    <ArbnAnteilKrankVers>3591.00</ArbnAnteilKrankVers><ArbnAnteilPflegVers>966.00</ArbnAnteilPflegVers>
    <ArbnAnteilArblVers>546.00</ArbnAnteilArblVers>${over.reason ?? ''}
  </Besteuerungsgrund>
</VaSt_LStB>`;

export const benefits = (...amounts: string[]): string => `<?xml version="1.0" encoding="UTF-8"?>
<VaSt_LErsL xmlns="http://finkonsens.de/elster/elstervast/vastlersl/v202501" version="202501">
  <Zuflussjahr>2025</Zuflussjahr>
  <LeistungsEmpfaenger><IdNr>11111111111</IdNr><Name>Musterfrau</Name></LeistungsEmpfaenger>
  ${amounts.map((a) => `<Leistung><Betrag>${a}</Betrag><Art>Elterngeld</Art><LeistungsPflichtiger><Name>Elterngeldstelle Musterstadt</Name></LeistungsPflichtiger></Leistung>`).join('\n  ')}
</VaSt_LErsL>`;

export const insurance = `<?xml version="1.0" encoding="UTF-8"?>
<VaSt_KRV xmlns="http://finkonsens.de/elster/elstervast/vastkrv/v202501" version="202501">
  <BetroffenerFall><Meldejahr>2025</Meldejahr><BetroffenePerson><NatPerson><IdNr>22222222222</IdNr><Vorname>Max</Vorname><Name>Mustermann</Name></NatPerson></BetroffenePerson></BetroffenerFall>
  <Versicherung><Name>Beispiel Krankenkasse</Name></Versicherung>
  <Vertragsdaten><EinwilligDat>20200101</EinwilligDat>
    <Beitragsdaten><BetragArt>01</BetragArt><Beginn>202501</Beginn><Ende>202512</Ende><Waehrung>EUR</Waehrung><Betrag>1200.00</Betrag></Beitragsdaten>
    <Beitragsdaten><BetragArt>99</BetragArt><Betrag>5.00</Betrag></Beitragsdaten>
  </Vertragsdaten>
</VaSt_KRV>`;

const answer = (...contents: string[]): string => `<?xml version="1.0" encoding="UTF-8"?>
<Elster xmlns="http://www.elster.de/elsterxml/schema/v11"><TransferHeader version="11"/><DatenTeil>
${contents
    .map(
        (c) => `<Nutzdatenblock><NutzdatenHeader version="11"/><Nutzdaten>
<Datenabholung xmlns="http://finkonsens.de/elster/elsterdatenabholung/v3" version="32">${c}</Datenabholung>
</Nutzdaten></Nutzdatenblock>`,
    )
    .join('\n')}
</DatenTeil></Elster>`;

export const listingAnswer = (...receipts: { id: string; kind: string; hash?: string }[]): string =>
    answer(
        `<Anfrage idnr="11111111111" veranlagungsjahr="2025">${receipts
            .map(
                (r) =>
                    `<Id id="${r.id}" groesse="1500" belegart="${r.kind}" hashwert="${r.hash ?? 'a1'}" schemaversion="202501"/>`,
            )
            .join('')}</Anfrage>`,
    );

/** Each receipt by its id; undefined stands for one ELSTER could not hand out. */
export const pickupAnswer = (receipts: Record<string, string | undefined>): string =>
    answer(
        ...Object.entries(receipts).map(
            ([id, data]) =>
                `<Abholung id="${id}" idnr="11111111111" veranlagungsjahr="2025">${data === undefined ? '' : `<Datenpaket>${data.slice(0, 4)}\n   ${data.slice(4)}</Datenpaket>`}</Abholung>`,
        ),
    );
