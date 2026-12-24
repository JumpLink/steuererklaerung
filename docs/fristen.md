# Fristen und Termine

Die gesetzlichen Abgabetermine, gegen die `elster fristen` bzw. die „Fristen"-Ansicht rechnet.
Welcher Turnus für eine Entität gilt (monatlich / vierteljährlich / jährlich) und ob eine
Dauerfristverlängerung vorliegt, steht in ihrer `elster`-Sektion in `steuererklaerung.json` —
hier steht nur, was daraus folgt.

## Umsatzsteuer-Voranmeldung (USt-VA)
**Turnus:** Vierteljährlich (der hier beispielhaft angenommene Fall)
**Fälligkeit:** Bis zum 10. des Folgemonats nach Quartalsende.

| Zeitraum | Quartal | Abgabe & Zahlung bis |
| :--- | :--- | :--- |
| **Q4 / 2025** | Okt - Dez 2025 | **10. Januar 2026** |
| **Q1 / 2026** | Jan - Mär 2026 | **10. April 2026** |
| **Q2 / 2026** | Apr - Jun 2026 | **10. Juli 2026** |
| **Q3 / 2026** | Jul - Sep 2026 | **10. Oktober 2026** |
| **Q4 / 2026** | Okt - Dez 2026 | **10. Januar 2027** |

### Dauerfristverlängerung
Konfiguriert je Entität über `elster.ust_dauerfristverlaengerung` (Einrichtung → Betrieb oder
Einstellungen). `elster.deadline_extension_months` ist etwas anderes: die Fristverlängerung der
Jahreserklärungen.

* **Antrag:** Dauerfristverlängerung um einen Monat für USt-Voranmeldung und Vorauszahlungen
* **Vorteil:** Fristen verschieben sich um einen Monat (z.B. 10. Januar -> 10. Februar)
* **Kosten:** Für Quartalszahler kostenlos
* **Hinweis:** Nach Genehmigung gelten die verlängerten Fristen dauerhaft

### Keine Voranmeldung
* **Kleinunternehmer** (`invoicing.self.issuer.kleinunternehmer`): keine USt-VA und keine
  Umsatzsteuererklärung; die Anlage EÜR bleibt.
* **Vom Finanzamt befreit** (`elster.ust_va_befreit`, Einrichtung „Keiner, nur Jahreserklärung"):
  keine USt-VA, die Umsatzsteuererklärung bleibt.

Grenzen und Quellen: [references/tax-sources.md](references/tax-sources.md), Abschnitt §18/§19 UStG.

## Jährliche Steuererklärungen
**Fälligkeit:** In der Regel bis 31. Juli des Folgejahres (kann variieren, bitte prüfen).

* **Einnahmenüberschussrechnung (EÜR)**
* **Umsatzsteuererklärung**
* **Einkommensteuererklärung**
* **Gewerbesteuererklärung** (nur wenn Gewinn > 24.500 EUR)

## Fristen-Wächter: Erinnerung und Kalender

Die offenen Posten aus Paperless (`payment_status = offen`, mit Fälligkeitsdatum) lassen sich als
Desktop-Benachrichtigung und als Kalender-Feed ausgeben. Beides liest nur.

```sh
steuer notify_deadlines [--leadDays 7] [--printOnly]
steuer write_deadlines_ics --out ~/.local/share/steuer/fristen.ics --yes
```

- **`notify_deadlines`** meldet in einer Benachrichtigung, wie viele Posten überfällig oder innerhalb von
  `--leadDays` Tagen (Standard 7) fällig sind, mit Korrespondent, Titel, Fälligkeit und Betrag. Ist nichts
  fällig, passiert nichts (`"due": 0`, Exit-Code 0). Lässt sich die Benachrichtigung nicht zustellen (kein
  Desktop, kein Benachrichtigungsdienst), steht der Inhalt auf der Konsole und der Exit-Code ist 1.
  `--printOnly` gibt den Text nur aus.
- **`write_deadlines_ics --out <Datei>`** schreibt je Posten mit Fälligkeit einen ganztägigen Termin am echten
  Fälligkeitstag, mit Erinnerung 3 Tage vorher. Überfällige Posten behalten ihr Datum und beginnen mit
  „ÜBERFÄLLIG: ". Die Termin-ID leitet sich aus der Paperless-ID ab; ein erneuter Lauf aktualisiert
  die Einträge, statt sie zu verdoppeln. `--includeTaxDates` nimmt noch nicht abgegebene Erklärungen und
  noch nicht bezahlte Steuerbeträge dazu. Ohne `--yes` fragt der Befehl nach, bevor er die Datei ersetzt.

Zum regelmäßigen Ausführen taugt ein Timer des Systems (z. B. ein systemd-User-Timer, der erst
`write_deadlines_ics`, dann `notify_deadlines` aufruft).

## Offene Posten mit Buchungen abgleichen

Zu jedem offenen Posten (`payment_status = offen`) sucht der Abgleich die Zahlung auf dem Konto. Nur
wenn **genau eine** Buchung die Mindestpunktzahl von 60 (Rohwert des Abgleichs) erreicht, wird sie mit
dem Beleg verknüpft und der Beleg auf „bezahlt" gesetzt. Zwei oder mehr starke Treffer gelten als
mehrdeutig, ein bester Treffer unter 60 als zu schwach, ein schon bezahlter Beleg wird übersprungen —
diese Fälle bleiben für dich zur Prüfung. Die Regel gilt auch je **Buchung**: Ist eine Buchung der einzige
starke Treffer mehrerer Belege (Entscheidung `ambiguous`, Grund `shared-transaction`, mit den
konkurrierenden Beleg-IDs) oder hängt sie schon an einem anderen Beleg (Grund `transaction-linked`),
wird keiner dieser Belege verknüpft — eine Zahlung macht nie mehrere Rechnungen bezahlt. Hat der
Mandant keine Konten im Buchungsspeicher, steht im Plan ein `warning` (auf der Konsole eine
Warnzeile), statt dass still alles „ohne Treffer" ist. Alles läuft über das DMS des Mandanten.

```sh
steuer reconcile open-items [--entity <id>] [--min-score <n>]           # zeigt nur den Plan
steuer reconcile open-items [--entity <id>] [--min-score <n>] --apply   # schreibt Verknüpfung und Status
```

Für externe Agenten gibt es zwei MCP-Werkzeuge: `plan_reconcile_open_items` (lesend, Plan) und
`apply_reconcile_open_items` (schreibend, nur mit „Schreibende Werkzeuge erlauben"); beide nehmen
optional `min_score` (Standard 60).
Je Beleg steht im Ergebnis die Entscheidung: `link`, `ambiguous`, `below-threshold`, `no-candidate`,
`already-paid` oder `not-found`.
