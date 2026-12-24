# Prozess: Jahresabschluss & EÜR

**Ziel:** Jährliche Gewinnermittlung und Steuererklärungen.

## Einnahmenüberschussrechnung (EÜR)

* **Prinzip:** Einnahmen - Ausgaben = Gewinn.
* Formular: Anlage EÜR in ELSTER.
* Wird zusammen mit der Einkommensteuererklärung abgegeben.

## Umsatzsteuererklärung

* Zusammenfassung aller Voranmeldungen des Jahres.
* Korrektur eventueller Fehler aus den Voranmeldungen.
* Berechnung der endgültigen Zahllast für das Jahr.

## Vorbereitung für den Steuerberater (falls vorhanden) oder Selbsterstellung

* Vollständigkeit aller Belege prüfen (Lückenlosigkeit).
* Bankkontoumsätze mit Belegen abgleichen.
* Anlagenverzeichnis führen (für Abschreibungen, z.B. Laptop, Server).

## Tooling-gestützter Ablauf (steuererklaerung-CLI)

Gewinnermittlung per EÜR aus Paperless-Belegen + Kontobewegungen. Funktioniert auch für
**geschlossene Konten** (aufgelöstes Unternehmen, gekündigtes Bankkonto), deren Verlauf nur noch
als CAMT-Export vorliegt und nicht mehr über die Qonto-API erreichbar ist.

### Datengrundlage

* **Belege:** Paperless-NGX (Ein-/Ausgangsrechnungen mit extrahierten Feldern + `accounting_category`).
* **Kontobewegungen:** lokaler Transaktions-Store (`cli/transactions-data/`, gitignored). Geschlossene
  Konten per `import_account_file --format camt --path <camt-export>` als `camt:<iban>` einlesen.
* **Prinzip:** EÜR ist **Zufluss-/Abflussprinzip** (§11 EStG) — maßgeblich ist das **Zahldatum**
  (Bankbuchung), nicht das Rechnungsdatum. Deshalb muss jeder Beleg an seine Buchung gekoppelt sein.

### Ablauf

1. **CAMT importieren** (einmalig, nur bei geschlossenem/Fremdkonto):
   `gjsify run start import_account_file --format camt --path <pfad-zum-camt-export>`
2. **KI-Felder + Buchungskategorie** über alle Jahres-Belege (überschreibend):
   `gjsify run start extract_incoming_invoice_fields --force --from <jahr>-01-01 --to <jahr>-12-31`
   (und `extract_outgoing_invoice_fields`). Füllt Beträge, Datum und `accounting_category` (SKR03).
3. **Beleg ↔ Zahlung abgleichen** (setzt das Zahldatum aus dem Store):
   `gjsify run start reconcile_store_batch --year <jahr> --dryRun` prüfen, dann ohne `--dryRun`.
   Der Matcher nutzt Betrag + Richtung + **Rechnungsnummer im Verwendungszweck** + **nächstes Datum**
   (wiederkehrende gleiche Beträge) und verknüpft jede Buchung nur einmal (Dedup).
   *Live-Qonto-Konto:* stattdessen der bestehende Qonto-Abgleich (`match_qonto_paperless`).
4. **Lückenlosigkeit prüfen** (= „Bankkontoumsätze mit Belegen abgleichen"):
   `gjsify run start get_store_reconciliation_status --year <jahr>` → Buchungen ohne Beleg / Belege ohne Zahlung,
   inkl. belegfreier Buchungen (Übertrag, Gebühren, Privatentnahme).
5. **EÜR-Zahlen + Vollständigkeit:**
   `gjsify run start euer_report --year <jahr> --by documents` (beleg-getrieben) → Summen je Kategorie + Kennzahlen.
   `gjsify run start euer_report --year <jahr>` (**transaktions-getrieben**, die Voreinstellung) → summiert
   **jede** Bankbuchung (Beleg liefert Netto/USt, EUR-Betrag aus der Buchung → Fremdwährung gelöst),
   kategorisiert beleglose Posten per Regel und weist **unklassifizierte Buchungen als echte Lücken** aus.
   Der transaktions-getriebene Modus ist die eigentliche **Vollständigkeitsprüfung**: erst wenn dort keine
   Buchung mehr „unklar" ist, ist die EÜR vollständig. Abgrenzung der Firma über die Konten
   (`--accountKeys`, Default: die Konten der Entität).

### Formular-Output — Stand

Jedes Formular hat `<formular>_report` (Zusammenfassung), `generate_<formular>_xml` (das XML, wie ERiC es
prüft und sendet) und `validate_<formular>_eric`. `write_pruefblatt --form <formular>` schreibt das
Prüf-Datenblatt als PDF, `write_filing_xml --form <formular>` die XML-Datei. Die fünf betrieblichen
Formulare waren am 2026-07-15 **ERiC-validiert**.

| Erklärung | XML | Abgabeweg |
|-----------|-----|-----------|
| **USt-VA** (Voranmeldung) | ✅ `write_filing_xml --form ustva` | **XML-Upload** in Mein ELSTER (als einziges Formular unterstützt das Portal den Import). |
| **Anlage EÜR** | ✅ `generate_euer_xml` (`EUER_2025`) | Web-Formular; bei einer GbR fährt sie *innerhalb* der Feststellung mit. |
| **USt-Jahreserklärung** | ✅ `generate_uste_xml` (`USt_2025`) | Web-Formular aus dem Prüf-Datenblatt. |
| **Gewerbesteuererklärung** | ✅ `generate_gewst_xml` (`GewSt_2025`) | Web-Formular. |
| **Feststellungserklärung** (GbR) | ✅ `generate_feststellung_xml` (`FEIN_90_2025`) | Web-Formular (ESt 1 B). |
| **Einkommensteuer** (privat) | ✅ `generate_est_xml` (Schema `E10`, siehe [references/elster-schemas.md](../references/elster-schemas.md)) | Web-Formular; `est_report` liefert die Schätzung. |

> ⚠ **Warum trotz XML das Web-Formular?** Der Portal-Import akzeptiert nur die USt-VA; der direkte
> ERiC-Versand (`submit_filing`) war beim Schreiben dieser Notiz mangels **Hersteller-ID** gesperrt; die Release-Builds
> tragen inzwischen eine eigene (Stand: [eric.md](../agents/eric.md)). Das XML dient hier als
> *Plausibilitätsprüfung* (`validate_<formular>_eric`) und Grundlage des Prüf-Datenblatts — eingetragen wird
> von Hand. Siehe Memory `elster-manual-xml-upload`.

> ⚠ Die Kz-Zuordnung der Anlage EÜR (SKR03 → Kennzahl) in `euer_report` ist **Best-Effort** —
> vor Abgabe gegen das offizielle Anlage-EÜR-Formular prüfen.

> ⚠ **Zahlen immer aus einem frischen Build.** `app/dist/*.mjs` sind Artefakte und veralten still;
> ein altes Bundle liefert plausibel aussehende, falsche Beträge. Vor jeder Abgabe neu bauen
> (`npx gjsify build src/index.ts --app node --outfile dist/steuer.node.mjs --external koffi`;
> die Prüfblätter brauchen den `--app gjs`-Build wegen Cairo/Pango).

### Anlagenverzeichnis (AfA)

GWG (`0420 Büroeinrichtung/GWG`) und der AfA-Betrag (`4830 Abschreibungen (AfA)`) erscheinen als
eigene Kategorien im EÜR-Report. Der **AfA-Betrag selbst** (Anlagenverzeichnis, Nutzungsdauer,
mehrjährige Verteilung für Laptop/Server …) wird **nicht** vom Tool berechnet — Anlagenverzeichnis
manuell führen und den Jahres-AfA-Betrag als Buchung/Beleg mit Kategorie `4830` einstellen.

Die `accounting_category` deckt einen vollständigen SKR03-Satz für eine Dienstleistungs-GbR ab
(Einnahmen 19/7 %/§13b/steuerfrei/sonstige; Ausgaben inkl. Personal, Miete/Raumkosten, Versicherung,
Künstlersozialkasse, Werbung, Reise/Bewirtung, Fortbildung, AfA; neutral inkl. USt-Zahllast und
Gewerbesteuer) — siehe `ACCOUNTING_CATEGORY_OPTIONS` in der CLI.
