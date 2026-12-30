# Die native App — Ansicht für Ansicht

Die **native GTK-4-/libadwaita-Oberfläche** (`app/src/frontends/desktop`) ist eine von vier
Oberflächen über demselben Kern — neben CLI, `steuer web` und dem MCP-Server. Sie rendert mit
echten Adwaita-Widgets und importiert die Aktionen **im selben Prozess (kein HTTP)**. Dieser
Rundgang zeigt jeden Bildschirm und erklärt, wofür er da ist.

- **App-Id:** `eu.jumplink.Steuererklaerung` · **Untertitel:** „Native Vorschau" — sie ist eine.
- **Stand heute:** **lesen und prüfen zuerst.** Jede Ansicht zeigt und prüft; geschrieben wird nur
  an wenigen Stellen (Einstellungen, Beleg-Eingang, Anlageverzeichnis). Die Abgabe läuft über die CLI.
- **KI-Assistent:** bis 0.1.9 nicht dabei — kein Stern, kein Panel, kein Schalter. Danach ist er
  freiwillig und aus, bis du ihn einschaltest: [ki-und-mcp.md](ki-und-mcp.md).
- Quellen und Architektur: [`app/src/frontends/desktop/README.md`](../../app/src/frontends/desktop/README.md).

> **Alle Bilder stammen aus der Demo-Entität.** Erfundene Firma (*Fischer & Weber GbR*),
> erfundene Zahlen, erfundene Kunden — nachzulesen in
> [`app/demo/`](../../app/demo/). Nachstellen lässt sich jede Aufnahme mit `STEUER_DEMO=1`;
> wie genau, steht [unten](#die-bilder-neu-erzeugen). Aufnahmen aus dem eigenen, echten
> Datenbestand gehören nicht ins Repository — `docs/app/screenshots/` ist genau deshalb
> gitignoriert.

## Der Rahmen — auf jedem Bildschirm gleich

- **Sidebar (links):** oben die Identität — **Entitäts-Karte** (Firma bzw. `Privat`) und
  **Jahres-Segmente** —, darunter die dreizehn Navigationseinträge mit Titel, Untertitel und
  Adwaita-Symbol. Ein Wechsel von Entität oder Jahr lädt die aktive Ansicht neu.
- **Kopfzeile:** Titel und Untertitel der Ansicht, rechts der **Abgleich-Knopf** (Pfeile) und der
  Stern für den KI-Assistenten. Siehe „Abgleich im Hintergrund“ unten.
- **Assistent (rechts):** ein andockbares Panel, ab 1180 px Fensterbreite neben dem Inhalt,
  darunter als Overlay.

**Die Sidebar richtet sich nach der Entität.** Rein betriebliche Ansichten (Beleg-Eingang,
Rechnungen, Kontakte, Projekte, Auswertungen) verschwinden bei einer `privat`-Entität; **Steuer**
erscheint nur, wenn eine ELSTER- oder ESt-Konfiguration vorliegt. Deshalb zeigen die
GbR-Aufnahmen das volle Menü.

**Ladeverhalten.** Store-Ansichten erscheinen sofort — es ist ein lokaler, indizierter,
synchroner SQLite-Zugriff. Ansichten, die auf dem EÜR-Aggregat oder einem entfernten DMS
aufsetzen, zeigen erst einen Spinner („Berechne EÜR …"), damit die angezeigten Zahlen immer
das fertige Ergebnis sind und nie ein Zwischenstand.

---

## 1. Übersicht — Zahlen und was als Nächstes ansteht

![Übersicht](../screenshots/01-uebersicht-de.png)

Der Einstieg: Gewinn, Einnahmen, Ausgaben und die Steuer-Prognose des Jahres als Kacheln,
darunter **Als Nächstes** (die nächsten Fristen mit Fälligkeit und Begründung), der Verlauf von
Einnahmen und Ausgaben über die Monate, die Ausgaben nach Kategorie und die Liquidität.

Rechts im Bild das **Assistenten-Panel**. Es beantwortet Fragen in eigenen Worten („Wie hoch war mein
Gewinn?", „Welche Buchungen haben noch keinen Beleg?") und trägt auf Wunsch Dinge ein. Frage und
nachgesehene Daten gehen an den KI-Anbieter, den du ausgewählt hast. Was das heißt und was der Assistent
darf, steht in [ki-und-mcp.md](ki-und-mcp.md#der-ki-assistent). Er ist eine
bequeme Linse auf dieselben Daten, keine Steuerberatung.

## 2. Beleg-Eingang — Belege prüfen und zuordnen

![Beleg-Eingang](../screenshots/02-beleg-eingang-de.png)

Der erste von drei Reitern unter **Beleg-Eingang**, und die Arbeitsfläche für neue Belege: links
die Warteschlange, rechts der Beleg mit den extrahierten Feldern (Datum, Rechnungsnummer, netto,
USt), einem **Vorschlag für die passende Buchung** samt Trefferbegründung („Betrag exakt ·
gleiches Datum · Korrespondent ähnlich") und der Kategorie. Bestätigen übernimmt den
KI-Vorschlag, korrigieren überschreibt ihn — beides schreibt die Begründung an den Beleg zurück.

## 3. Offene Belege — die Vorsteuer-Lücke

![Offene Belege](../screenshots/03-offene-belege.png)

Der prüfungsrelevante Rest: Ausgaben, die **Vorsteuer ziehen, aber keinen Beleg haben**. Die
Ansicht kreuzt die klassifizierten Zeilen des EÜR-Aggregats gegen die verknüpften Buchungen des
DMS und gruppiert die Treffer **nach Monat**, mit der betroffenen Vorsteuer je Monat und gesamt.
Das ist die Arbeitsliste zum Jahresabschluss: jede Zeile ist eine Rechnung, die noch fehlt, bevor
sich ihre Vorsteuer gefahrlos abziehen lässt.

## 4. Alle Belege — der Dokumentenbestand

![Alle Belege](../screenshots/04-belege-de.png)

Der dritte Reiter listet alle Belege des Entität-Jahres über denselben `DmsProvider`, den auch
die Web-Oberfläche benutzt: beim eingebauten DMS ein lokaler SQLite-Zugriff, bei einer
Paperless-Entität ein HTTP-Abruf. Kopfkarte mit Anzahl und Verknüpfungsquote, je Zeile
Korrespondent, Datum, Belegnummer, Betrag und die Buchungsverknüpfung.

Das Kamera-Symbol **Beleg scannen** macht aus Fotos einen Beleg: Die App findet das Papier im Foto, schneidet es aus, richtet es
gerade und hellt Schatten auf. Beim Speichern liest sie den Text und legt alle Seiten als eine
durchsuchbare PDF ab. Stimmt etwas nicht, lassen sich die Ecken verschieben, die Seite drehen und das
Aussehen ändern (Farbe, Graustufen, Schwarz-Weiß, wie fotografiert). Das alles rechnet das Gerät selbst,
ohne KI-Anbieter und ohne Netz; der gelesene Text dient der Suche und den Dokumentregeln. Bei einer
Paperless-Entität gehen Scans und hinzugefügte Belege in den Posteingang von Paperless.

Nennt der Text eines Belegs den Gesamtbetrag oder das Datum eindeutig, bietet **Beleg bearbeiten** beides zum
Übernehmen an, mit der Zeile, aus der es stammt, und ohne KI. Ist der Text nicht eindeutig, gibt es keinen Vorschlag.

Die Seiten kommen aus drei Quellen, auch gemischt in einem Beleg:

- **Foto aufnehmen** nimmt die Webcam oder die Kamera eines Linux-Telefons. Der Desktop fragt beim ersten
  Mal um Erlaubnis. Unter macOS und Windows gibt es diesen Knopf nicht.
- **Scanner benutzen** sucht Netzwerkscanner und Multifunktionsgeräte, die AirScan (eSCL) sprechen. Liegt
  Papier im Einzug, werden alle Blätter gescannt, sonst das Blatt auf dem Glas. Findet die Suche den
  Scanner nicht, geht auch seine Adresse. USB-Scanner ohne Netzwerk werden nicht unterstützt.
- **Fotos wählen** nimmt vorhandene Bilder.

Die Android-App hat denselben Scanner: Im Belegeingang öffnet **Beleg scannen** die Kamera-App des Telefons
oder die Fotoauswahl. Zuschnitt, Ecken, Drehen und Aussehen gehen wie am Schreibtisch, die fertige PDF geht
an Paperless, das den Text selbst liest.

Im eingebauten DMS kann eine Datei zu mehreren Entitäten gehören, etwa ein Brief vom Finanzamt, der die
GbR und dich privat betrifft: Füge sie einfach in beiden hinzu. Sie liegt nur einmal auf der Platte, aber
jede Entität hat eigene Angaben und Verknüpfungen. Löschen entfernt den Beleg nur aus der einen Entität;
die Datei verschwindet erst mit der letzten. So gilt immer die längste Aufbewahrung.

## 5. Buchungen — das Journal

![Buchungen](../screenshots/05-buchungen-de.png)

Alle Buchungen des Entität-Jahres über sämtliche Konten: oben eine Übersichtskarte (Anzahl,
Einnahmen, Ausgaben, Saldo), darunter Suche, Filter (Alle · Einnahmen · Ausgaben · **Ohne
Beleg**) und die einzelnen Buchungen, neueste zuerst. Jede Zeile zeigt Gegenpartei, Datum,
Kategorie und SKR-Konto; fehlende Belege sind markiert. Gelesen wird aus dem lokalen Store —
kein ausgehender Aufruf, die Ansicht ist sofort da.

## 6. Rechnungen — Ausgangsrechnungen und Wiederkehrendes

![Rechnungen](../screenshots/06-rechnungen-de.png)

Oben Offen / Überfällig / Bezahlt als Summen, dann zwei Abschnitte: **Wiederkehrende Rechnungen**
(Verträge mit Intervall, Fälligkeit und „Entwurf erstellen") und **Alle Rechnungen** mit
Statusfiltern. Je Zeile Kunde, Rechnungsnummer, Ausstellungs- und Fälligkeitsdatum, Betrag und
farbcodierter Status. Das Rechnungs-Backend ist pro Entität wählbar: Qonto oder das eigene
(Entwurf → Festschreiben → PDF → XRechnung → Storno).

**Jahr und Summen:** Die Liste zeigt bezahlte und stornierte Rechnungen des gewählten Jahres (nach
Ausstellungsdatum) und dazu alle noch unbezahlten — Entwurf, offen, überfällig — aus jedem Jahr, denn eine
Forderung endet nicht zum 1. Januar. Offen und Überfällig zählen deshalb jahresübergreifend, Bezahlt nur das
gewählte Jahr.

**Qonto nur mit Qonto-Konto:** Die Qonto-Zugangsdaten gelten für die ganze Installation. Eine Entität nutzt
Qonto für Rechnungen nur, wenn ihre Konten ein `qonto:`-Konto enthalten. Ohne dieses zeigt der Rechnungen-Tab
eine Hinweisseite („Kein Qonto-Konto") statt der Rechnungen einer anderen Entität; CLI und MCP melden
denselben Grund als Fehler und legen nichts an. Lösung: unter Einstellungen → Anbindungen ein Qonto-Konto
zuordnen oder das Rechnungs-Backend auf „Selbst" stellen. Ist nichts eingestellt, wählt die App das Backend
selbst: Qonto mit Qonto-Konto, sonst das eigene.

**Qonto-Rechnungen verwalten:** Das Detail zeigt Positionen, Beträge und Empfänger auch für Qonto. Dort und per
CLI/MCP kannst du

- eine offene Rechnung **als bezahlt markieren**, auf Wunsch mit der Buchung, die sie bezahlt hat. Ohne Datum gilt
  das Buchungsdatum. Ein Zahlungseingang kann mehrere Rechnungen begleichen: markiere jede mit derselben Buchung.
  Die Qonto-API kennt kein Feld für die Buchung, deshalb merkt sich die App die Verknüpfung selbst (Tabelle
  `invoice_payments`).
- eine offene Rechnung **stornieren**: Die App bucht in Qonto eine Gutschrift über den vollen Betrag, Qonto setzt
  die Rechnung dann auf storniert. `cancel_qonto_invoice` zeigt die Gutschrift erst als Vorschau und bucht nur mit
  `confirm`. Bezahlte Rechnungen, Anzahlungs- und Teilrechnungen, Lastschriften und Rechnungen mit festem Rabatt
  lehnt die App ab, weil sie sie nicht genau spiegeln kann; die stornierst du in Qonto.
- einen **Entwurf löschen**.

`get_invoice_capabilities` nennt unter `notes` je Lücke den Grund.

**Übersicht je Entität:** Der Tab „Übersicht" unter Rechnungen und `get_invoices_overview` (CLI, MCP) beantworten vier
Fragen: Was ging wann an wen raus? Welche wiederkehrende Rechnung kommt als Nächstes? Welche Arbeit steht noch auf
keiner Rechnung? Was ist offen, was bezahlt?

- Eine ausgestellte, unbezahlte Rechnung ohne vermerkten Versand steht ganz oben. Die App kennt nur, was sie selbst
  gesendet hat; bei Post oder Versand aus der Qonto-Oberfläche musst du selbst nachsehen.
- „Vermutlich schon bezahlt" heißt: Der Betrag ist mit der Rechnungsnummer auf dem Konto eingegangen, das Backend
  führt sie noch als unbezahlt. Sie zählt nicht als offen. Nennt ein Zahlungseingang mehrere Rechnungen, gilt er für
  jede davon, wenn er genau ihrer Summe entspricht; sonst für keine.
- Offene Zeit hat Stunden, aber keinen Betrag, weil die App keinen Stundensatz speichert.
- Ist das Backend nicht erreichbar, zeigt die Übersicht den Grund und trotzdem die wiederkehrenden Rechnungen und die
  offene Zeit.

**Per E-Mail senden:** Im Detail jeder abgeschlossenen Rechnung (Qonto wie eigenes Backend) schickt die App
die Rechnung über den SMTP-Zugang der Entität, mit dem PDF im Anhang, nach Vorschau und Bestätigung. Das
Versandkonto richtest du einmal unter Einstellungen → Anbindungen → E-Mail-Versand ein (Server, Port,
Verschlüsselung, Benutzer, Passwort, Absenderadresse). „Verbindung testen" meldet sich nur am Server an und
verschickt nichts; das Passwort liegt im Schlüsselbund, nie in der Konfiguration. Der Versanddialog zeigt nur
noch „Von: <Absender> (SMTP)"; ohne Konto verweist er mit „Versandkonto einrichten" in die Einstellungen. Bei
Qonto
lädt sie das PDF dafür über die Datei der Rechnung herunter; hat Qonto es nach dem Abschließen noch nicht
erzeugt (das dauert einige Sekunden), nennt die App das und sendet nichts. Ein Entwurf hat kein PDF.

**Zahlungslink in der Mail:** Bei Qonto-Rechnungen steht in der Mail die Zeile „Online ansehen und bezahlen:
<Link>", der öffentliche Link der Rechnung (`invoice_url`, `https://pay.qonto.com/invoices/…`). Im Text ist das
der Platzhalter `{zahlungslink}`. Hat die Rechnung keinen Link (eigenes Backend), entfällt die ganze Zeile.
Ohne Namen lautet die Sie-Anrede „Guten Tag,", die Du-Anrede „Hallo,".

**Verlauf pro Rechnung:** Jeder Versandversuch wird in der lokalen Datenbank (Tabelle `invoice_mails`)
vermerkt, auch ein Fehlschlag mit seiner Ursache: Zeitpunkt, Von, An, Betreff, Message-ID, Ergebnis. Kein
Text, kein Anhang, keine Zugangsdaten. Der Versanddialog zeigt „Achtung: schon gesendet am …" und listet die
bisherigen Versendungen. Ob Qonto selbst eine Rechnung per Mail verschickt hat, gibt die Qonto-API nicht her
(Rechnungsobjekt: [Doku](https://docs.qonto.com/api-reference/business-api/expense-management/client-quotes-notes/client-invoices/retrieve-a-client-invoice)),
deshalb zeigt die App nur, was sie selbst gesendet hat, und schreibt bei Qonto-Rechnungen nicht „nicht gesendet“.
`send_qonto_invoice` (Versand durch Qonto, mit Freigabe) trägt jeden Versuch in denselben Verlauf ein und nennt in
der Vorschau frühere Versendungen.

**Mailvorlagen:** Unter Einstellungen → Anbindungen → E-Mail-Vorlagen legst du benannte Vorlagen an
(z. B. „Hosting", „Dienstleistung"), je mit Betreff und Text für Du und optional für Sie (leer = Du-Text). Eine
Vorlage ist der Standard der Entität; ein Projekt und ein Vertrag können eine andere wählen (Reihenfolge:
Vertrag → Projekt → Standard der Entität → eingebauter Text). Im Versanddialog lässt sich die Vorlage
umschalten; Änderungen von Hand werden nur nach Rückfrage verworfen. Ohne Vorlagen bleibt alles wie bisher.
CLI: `steuer preview_recurring_invoice_email --id <id> --templateId <id>`.

**Platzhalter** (auch im Betreff; im Editor per Klick einfügen):

| Platzhalter | Wert |
|---|---|
| `{anrede}` | Anredezeile nach Du/Sie |
| `{kunde}` | Kundenname |
| `{rechnungsnummer}` | Rechnungsnummer (alt: `{nummer}`) |
| `{betrag}` / `{netto}` | Brutto- / Nettobetrag |
| `{datum}` / `{faelligkeit}` | Rechnungs- / Fälligkeitsdatum |
| `{leistungszeitraum}` | Leistungszeitraum (alt: `{periode}`) |
| `{positionen}` | Titel der Positionen |
| `{domain}` / `{projekt}` | Domains bzw. Bezeichnung / Projektname |
| `{zahlungslink}` | Link zum Ansehen und Bezahlen |
| `{gruss}` / `{aussteller}` | Grußformel / Name des Ausstellers |

Fehlt ein optionaler Wert (`zahlungslink`, `leistungszeitraum`, `projekt`, `positionen`, `domain`, `datum`,
`netto`), entfällt die ganze Zeile; ohne Fälligkeit entfällt nur „fällig am …". Fehlt ein Pflichtwert
(`rechnungsnummer`, `betrag`, `kunde`, `anrede`, `aussteller`), bleibt die Stelle leer und die Vorschau meldet
„Fehlende Werte". Ein **unbekannter Platzhalter** (Tippfehler wie `{betrg}`) sperrt das Senden: der Dialog
deaktiviert „Vorschau und Senden", die CLI und der Kern verweigern den Versand.

**Mailvorschau auf der Kommandozeile:** `steuer preview_recurring_invoice_email --id <id>` zeigt die Mail zur zuletzt
ausgestellten Rechnung des Vertrags (Nummer, Betrag, Fälligkeit, Zahlungslink) mit derselben Anrede wie der
Dialog: Projekt-Ansprechperson vor Vertrag. Nicht die Folgeperiode: die gibt es erst als Rechnung, wenn sie
erstellt ist. Gibt es noch keine Rechnung, sagt der Befehl das.
`steuer send_recurring_invoice_email --id <id> --to <adresse> --digest <digest>` sendet genau diese Mail nach
Rückfrage: mit der Rechnung als PDF, mit Kopie im Gesendet-Ordner und mit Eintrag im Verlauf. `to` und `digest`
stehen in der Vorschau; hat sich die Mail seitdem geändert, geht sie nicht raus. Einen Entwurf oder eine stornierte Rechnung verschickt er
nicht.

**Rechnungsnummer abgleichen:** „Entwurf erstellen" trägt die Nummer des Entwurfs ein (bei Qonto eine
`-PROFORMA`-Nummer). Die endgültige Nummer gibt es erst nach dem Festschreiben, und nach einem Storno
gilt die Ersatzrechnung. Beim Laden der Rechnungen zieht die App die letzte Rechnung jedes Vertrags
deshalb auf den Stand im Backend nach (Nummer, Datum, Link). Nach einem Storno folgt sie der neuen
Rechnung zum selben Kunden und Leistungszeitraum; der Versandvermerk der stornierten Rechnung entfällt,
weil diese Mail für die alte Rechnung ging. Zeitraum und nächste Fälligkeit bleiben unberührt. Ohne
Ersatzrechnung bleibt der Eintrag stehen. Von Hand:

```sh
steuer reconcile_recurring_invoices --entityId firma --dryRun   # zeigt nur, was sich änderte
steuer reconcile_recurring_invoices --entityId firma
```

**Anschreiben:** Jeder wiederkehrende Posten kann einen Text über den Positionen tragen
(„Wiederkehrend bearbeiten → Anschreiben"), samt Anrede, Anrede-Form (Du oder Sie; ohne Angabe Du) und Grußformel des Kunden und einer
Live-Vorschau. Die Vorlage kennt die Platzhalter `{anrede}`, `{kunde}`, `{domain}`, `{periode}`,
`{vorperiode}`, `{paket}`, `{gruss}` und `{aussteller}`; ein unbekannter Platzhalter wird beim
Speichern abgelehnt. Ohne eigenen Text gilt das Standard-Anschreiben der Entität für die jeweilige Form
(Einstellungen → Rechnungsstellung, getrennt für Du und Sie), ohne beides gibt es keins. Fehlt die
Anrede, entfällt `{anrede}` samt Leerzeichen („Hallo,“ statt „Hallo Firma,“) und die Vorschau
sowie `create_recurring_invoice_draft --dryRun` weisen darauf hin. Fehlt die Grußformel, steht „Beste Grüße“
(Du) bzw. „Mit freundlichen Grüßen“ (Sie). Das Anschreiben ist die Qonto-Kopfzeile bzw. der
Kopftext der eigenen Rechnung.

**Projekte:** Die Ansicht **Projekte** (Sidebar, unter Steuer) listet sie mit Kunde, Domains und der Zahl der
zugeordneten Posten; „Projekt hinzufügen“ und ein Klick auf eine Zeile öffnen das Formular (Name, Kunde per
Kontaktauswahl, Domains, Kontaktperson, Notiz). Löschen verweigert die App, solange ein Posten am Projekt hängt. In
„Wiederkehrend bearbeiten“ wählt man Kunden-Kontakt und Projekt; angeboten werden nur die Projekte dieses Kunden,
und die Vorschau nennt, wer angesprochen wird und woher die Anrede kommt. Ein Projekt bündelt einen Kunden (Kontakt), dessen Domains und optional die
Kontaktperson, die im Anschreiben angesprochen wird (Anrede, Vorname, Du oder Sie). Mehrere
wiederkehrende Posten können zum selben Projekt gehören (etwa Hosting und Domain einer Website),
ein Posten gehört zu höchstens einem Projekt. Projekte sind freiwillig: Ohne sie arbeiten Posten
und Zeiten unverändert weiter. Die Anrede im Anschreiben folgt dieser Kette, getrennt für Anrede
und Du/Sie: Kontaktperson des Projekts → `customer.greeting` bzw. `customer.formality` des Postens
→ leer mit dem Hinweis „Anrede fehlt“ (Du ist die Vorgabe). Der Kundenname springt nie ein.
Das Projekt eines Postens muss zum selben Kunden gehören; ein unbekanntes oder fremdes Projekt
wird beim Speichern und beim Anschreiben mit einer klaren Meldung abgelehnt.

```sh
steuer add_project --entityId firma --input '{"input": {"name": "Website Relaunch", "contactId": "c_…",
    "domains": ["beispiel.de"], "contactPerson": {"greeting": "Silke", "formality": "sie"}}}'
steuer list_projects --entityId firma
steuer update_project --entityId firma --id website-relaunch --patch '{"contactPerson": {"greeting": "Frau Muster"}}'
steuer update_project --entityId firma --id website-relaunch --patch '{"contactPerson": {"formality": null}}'
steuer set_schedule_project --id beispiel-hosting --entityId firma --projectId website-relaunch
steuer suggest_projects --entityId firma       # schlägt Projekte aus Kunde + Domains vor
```

`suggest_projects` schreibt nichts: Es gruppiert die Posten je Kunde nach gemeinsamen Domains.
`remove_project` verweigert, solange ein Posten am Projekt hängt. `null` leert ein Feld: Ohne eigene
Anredeform gilt wieder die `customer.formality` des Postens; Anrede und Vorname bleiben.

**Zeiten und Projekte:** `--project` bei `start_tracking` und `add_time_entry` nimmt eine Projekt-Id oder einen Projektnamen.
Bei einem eindeutigen Treffer trägt der Eintrag die Projekt-Id und den Kunden des Projekts, sonst
bleibt es beim freien Namen wie bisher. Der Import des alten Trackers legt nie ein Projekt an; er
ordnet Namen nur zu und listet, was zu keinem Projekt und keinem Kunden passt.

In der Ansicht **Zeiten** wählt man das Projekt beim Starten des Timers aus einer Liste (alle Projekte der
Entität; „Kein Projekt“ lässt das freie Namensfeld stehen). Ein Projekt setzt Namen, Projekt-Id und Kunden
des Eintrags wie `start_tracking --project`. In der Liste der erfassten Zeiten ordnet der Stift-Knopf einen
Eintrag einem Projekt zu oder löst ihn davon; angeboten werden die Projekte des Kunden des Eintrags, ohne
Kunde alle. Einträge auf einer Rechnung oder einem Entwurf bleiben unverändert. Listen und die Summe „Noch nicht abgerechnet“
zeigen den aktuellen Projektnamen, bei Einträgen ohne Projekt das gespeicherte Label.

## 7. Kontakte — Kunden und Lieferanten

![Kontakte](../screenshots/07-kontakte.png)

Der gemeinsame Stamm für Kunden (→ Rechnungen) und Lieferanten/Korrespondenten (→ Belege), auf
die Entität eingegrenzt. „Importieren" holt vorhandene Datensätze aus den verbundenen Diensten
und verknüpft sie, statt Dubletten anzulegen. Bei Kunden mit offenen Rechnungen steht der offene
Betrag in der Zeile.

## 8. Auswertungen — BWA und Einblicke

![Auswertungen](../screenshots/08-auswertungen-de.png)

Oben die betriebswirtschaftliche Auswertung: Gesamtleistung, Rohertrag, Betriebskosten und
Betriebsergebnis als Summen über einer **Monatsmatrix** (Jan–Dez, Erträge, Kostengruppen,
Ergebnis, Renditen). Darunter **Einblicke** — Hinweise, die sich aus den eigenen Zahlen ergeben
(nicht erfasste USt-Vorauszahlungen, Vorsteuer ohne Beleg, unklassifizierte Buchungen,
Kleinunternehmer-Grenze) mit dem jeweiligen Betrag und der Rechtsgrundlage. Ausdrücklich als
„keine Steuerberatung" gekennzeichnet.

## 9. Steuer › Erklärung — der Weg zur Abgabe

![Steuererklärung](../screenshots/09-steuererklaerung-de.png)

Der erste Reiter des Steuer-Hubs und die Antwort auf „kann ich abgeben?". Oben die
voraussichtliche Nachzahlung mit ihren Bestandteilen, darunter der Abgabestatus mit dem Grund,
warum er so ist. Die fünf Schritte darunter — **Vollständig · Anpassung · Formulare · Prüfung ·
Abgabe** — sind der Ablauf: sind alle Buchungen klassifiziert (und wie: über Beleg oder über
Regel), sind die nicht zahlungswirksamen Anpassungen erfasst (AfA, Privatanteil,
Betriebsaufgabe), stehen die Formulare mit ihren Kennzahlen und Exporten, und was ist vor der
Abgabe noch zu klären.

**Vor der Übermittlung sichern.** Die ERiC-Lizenz verlangt den Hinweis, die eigenen Daten zu
sichern; der Datenschutzdialog vor der ersten Übermittlung nennt ihn ebenfalls. Lege vor jeder
Übermittlung und auch sonst regelmäßig eine Sicherung an: **Einstellungen → Sicherung → „Jetzt
sichern"** (Details: [Sicherung und Wiederherstellung](backup.md)).

**Vom Telefon oder einem anderen Gerät abgeben.** ERiC gibt es nur für x86-Prozessoren. Auf einem
Gerät mit einer Kopie der Daten prüft und sendet deshalb das Hauptgerät, mit dem dort eingerichteten
Zertifikat. Snapshot und Freigabe entstehen am Hauptgerät. Danach reicht auf dem anderen Gerät die
PIN des Zertifikats: Du gibst sie jedes Mal neu ein, sie geht verschlüsselt an das Hauptgerät und wird
nirgends gespeichert. Das Hauptgerät muss dafür laufen und verbunden sein.

![Datenschutzdialog mit Sicherungshinweis](../screenshots/datenschutz-dialog-de.png)

## 10. Steuer › EÜR — Anlage EÜR

![Anlage EÜR](../screenshots/10-euer-de.png)

Die Gewinnermittlung nach § 4 Abs. 3 EStG: Betriebseinnahmen, Betriebsausgaben, Gewinn und
USt-Zahllast, darunter Einnahmen und Ausgaben nach Kategorie mit SKR-Konto und Buchungszahl.
Jede Zeile lässt sich bis auf die einzelnen Buchungen aufklappen — das ist der Kern der
Gegenprüfbarkeit. Das Download-Symbol exportiert das **Prüf-Datenblatt als PDF**. Alle
Steuer-Reiter rechnen aus **einem gemeinsamen, zwischengespeicherten EÜR-Aggregat**, sodass
Feststellung, GewSt und USt-Jahreserklärung garantiert dieselbe Grundlage haben.

## 11. Steuer › Anlagen — Anlageverzeichnis und AfA

![Anlagen](../screenshots/11-anlagen.png)

Die nicht zahlungswirksame Jahresbuchung: Anlage AVEÜR mit linearer AfA nach § 7 EStG, getrennt
nach beweglichen Wirtschaftsgütern und Gebäude/Einbauten. Je Position Anschaffungskosten, Datum,
Nutzungsdauer, AfA des Jahres und Restbuchwert zum 31.12.; die Jahres-AfA fließt direkt in die
EÜR. Ein Wirtschaftsgut lässt sich hier erfassen.

## 12. Steuer › Steuerkonto — was tatsächlich geflossen ist

![Steuerkonto](../screenshots/12-steuerkonto.png)

Das Gegenstück zu den Formularen: nicht was geschuldet wird, sondern was wirklich ans Finanzamt
gezahlt und von dort erstattet wurde, klassifiziert aus den importierten Buchungen und
aufgeschlüsselt **nach Steuerart**. Reine Store-Auswertung, kein ausgehender Aufruf.

## 13. Steuer (privat) — Einkommensteuer

![Private Einkommensteuer](../screenshots/13-est-privat.png)

Bei einer `privat`-Entität wird aus dem Steuer-Hub die Einkommensteuer: voraussichtliche
Erstattung oder Nachzahlung, zu versteuerndes Einkommen, festzusetzende ESt — und darunter die
**Steuer-Themen** (Arbeit und Werbungskosten, Zuhause und Handwerker, Versicherungen und
Vorsorge, Gesundheit, Spenden, haushaltsnahe Dienstleistungen). Jedes Thema nennt den erfassten
Betrag, die Wirkung auf die Steuer und die Regel dahinter in einem Satz — inklusive der Fälle,
die *keine* Wirkung haben (hier: Gesundheitskosten unter der zumutbaren Belastung). Der Reiter
**Assistent** führt durch die Erfassung fehlender Angaben.

## 14. Verträge — Laufzeit, Kündigungsfristen, Abbuchungen

![Verträge](../screenshots/14-vertraege.png)

Jeder laufende Vertrag mit Vertragspartner, Betrag samt Zahlungsintervall und — als Kennzeichen
rechts — der **nächsten Kündigungsfrist**: „noch 9 Tage" rot, sobald sie in zwei Wochen oder eher
abläuft, sonst gedämpft; „jederzeit" für Verträge ohne Mindestlaufzeit, „Gekündigt" bzw.
„Beendet" für die, bei denen nichts mehr zu tun ist. Die vier Kennzahlen oben nennen die
monatliche und die jährliche Belastung, wie viele Fristen nah sind und wie viele Verträge einen
Befund haben. Die Chips filtern auf **Aktiv**, **Frist nah** oder **Archiviert**.

Die zweite Zeile jedes Eintrags ist der **jüngste Befund** aus dem Abgleich mit den Buchungen:
eine fehlende Abbuchung, eine zurückgebuchte, ein geänderter Betrag (mit dem Hinweis auf eine
Preiserhöhung) — oder, wenn es nichts Vertragsspezifisches gibt, dass für das Konto seit einem
Datum keine Kontodaten mehr vorliegen. Alle Fristen zusammen lassen sich über **Fristen
exportieren** als `.ics` in den Kalender legen.

Ein Klick öffnet die Detailansicht: Stammdaten, die Herleitung der Frist, sämtliche Befunde, die
**Abbuchungs-Kandidaten** (zuordnen, ablehnen, wieder lösen) und die verknüpften Belege.
**Bearbeiten** öffnet dasselbe Formular wie **Neuer Vertrag** — jedes schreibbare Feld, von der
Mindestlaufzeit über die Kündigungsfrist und Verlängerung bis zur Gläubiger-Id, an der eine
SEPA-Lastschrift erkannt wird. **Archivieren** nimmt den Vertrag aus der Liste, ohne ihn zu löschen.

**Aus dem Dokument auslesen** (nur wenn der Assistent eingeschaltet und eine KI eingerichtet ist):
hinter jedem verknüpften Beleg steht **Auslesen**, im Formular für einen neuen Vertrag gibt es
dafür ganz oben die Gruppe **Die Daten aus einem Dokument übernehmen**. Gelesen werden
Vertragspartner, Vertragsnummer, Beginn, Mindestlaufzeit, Verlängerung, Kündigungsfrist,
automatische Verlängerung, Betrag und Intervall. Das Ergebnis ist ein **Vorschlag**: je Feld der
gelesene Wert, der bisher eingetragene daneben, die Sicherheit und die Textstelle, aus der er
stammt. Übernommen wird nur, was eingeschaltet ist, und erst beim Speichern — eine KI liest einen
Vertrag, sie unterschreibt ihn nicht. Eine um einen Monat falsche Kündigungsfrist verlängert
sonst still um ein Jahr. Gratis gehostete Modelle sind für diesen Weg gesperrt (ein Vertrag nennt
Anbieter, Konto und oft die IBAN); die Sperre greift, bevor der Text das Gerät verlässt.

Als Kommandos: `steuer list_contracts`, `match_contract`, `list_contract_deadlines` und weitere — siehe
[`app/README.md`](../../app/README.md).

## 15. Konten — Anbindungen und Import

![Konten](../screenshots/15-konten.png)

Alle verbundenen Konten über **alle** Entitäten (diese Ansicht ist global): Qonto, FinTS/Bank,
CAMT-Dateien, PayPal. Je Zeile Quelle, zugehörige Entität, abgedeckter Zeitraum, Saldo und ob es
eine **live**-Verbindung oder eine importierte **Datei** ist. Darunter die Systembibliotheken:
hier wird ERiC gesucht — leer bedeutet `ERIC_HOME` bzw. der Standardpfad.

## 16. Einstellungen — Stammdaten, Anbindungen, Assistent

![Einstellungen](../screenshots/16-einstellungen.png)

Die Ansicht, die tatsächlich schreibt: Beleg-Verwaltung (eingebautes DMS oder Paperless),
Rechnungsstellung (Anbieter, Zahlungsempfänger-IBAN, Zahlungsziel, Nummernpräfix) und die
**Betriebsstammdaten**, die in die Anlage EÜR gehen. Weiter unten der integrierte Assistent und
der MCP-Server: ob externe Assistenten sich verbinden dürfen, ob **schreibende** Werkzeuge über
die schreibgeschützte Voreinstellung hinaus geöffnet werden, und welche Werkzeuggruppen sichtbar
sind. Änderungen greifen beim nächsten Start des MCP-Servers. **Externen Agenten verbinden …**
zeigt den passenden Konfigurationsausschnitt je Client, siehe [mcp-clients.md](mcp-clients.md). Die Gruppe **Abgleich** schaltet den
Hintergrund-Abgleich ein oder aus und setzt die Abstände.

Ganz oben stehen zwei Gruppen, die nicht im Manifest landen, sondern in der Einstellungsdatei des
Benutzers (`$XDG_CONFIG_HOME/eu.jumplink.Steuererklaerung/settings.json`):

- **Allgemein:** Wechsel zwischen Demo und eigenen Daten (nach Rückfrage startet die App neu — ein
  laufender Prozess wird nie auf den anderen Bestand umgebogen), „Einführung erneut anzeigen" und
  der Schalter **KI-Assistent** — unabhängig vom MCP-Server, siehe
  [ki-und-mcp.md](ki-und-mcp.md). Ist er an, erscheint weiter unten die Gruppe **Assistent**: Verbindung
  testen, KI-Anbieter, was er ändern darf, Gespräche.
- **Sicherung:** „Jetzt sichern", letzte Sicherung, Ordner und wie viele behalten werden. Was
  gesichert wird und wie man wiederherstellt: [backup.md](backup.md).

![Einstellungen: Allgemein und Sicherung](../screenshots/welcome-settings.png)

## Erster Start — die Einführung

Wer die App zum ersten Mal öffnet — **keine** Einstellungsdatei mit abgeschlossener Einführung und
**kein** Manifest (`steuererklaerung.json` oder das ältere `buchhaltung.json`) —, sieht eine kurze
Einführung: was die App tut und dass die Daten lokal bleiben, dass sie eine frühe, größtenteils mit KI
geschriebene Version und keine Steuerberatung ist, mit einem Knopf zum Melden von Fehlern,
dann die Wahl zwischen Demo, eigenen Daten (weiter zum Einrichtungsassistenten) und „Ich habe schon
eine steuererklaerung.json" (zeigt, wo die App sie sucht). Zuletzt die optionalen Anbindungen und
der KI-Assistent, standardmäßig aus. Bestehende Installationen haben ein Manifest und sehen die
Einführung deshalb nie. „Später" schließt sie, ohne etwas zu speichern; sie kommt beim nächsten
Start wieder. Erneut öffnen: Hauptmenü → „Einführung" oder Einstellungen → Allgemein.

| | |
|---|---|
| ![Einführung, Start](../screenshots/welcome-start.png) | ![Einführung, Bevor du anfängst](../screenshots/welcome-notice.png) |
| ![Einführung, Demo oder eigene Daten](../screenshots/welcome-choice.png) | |

Englische Fassungen: `welcome-*-en.png`. Erzeugt von `app/dev/welcome-e2e.sh <ordner>`.

---

## Nicht abgebildet

- **Zeiten** (Timer und offene Stunden, Grundlage für „Rechnung aus erfassten Zeiten") — im
  Demo-Bestand leer, ein Bild davon zeigte nichts.
- **Steuer › USt-VA** — die Voranmeldung wird bislang ausschließlich aus Paperless-Dokumenten
  aggregiert (`app/src/core/elster/ustva-aggregate.ts`), nicht über den `DmsProvider`. Die
  Demo-Entität nutzt das eingebaute DMS, deshalb bleibt der Reiter dort leer. Mit einer
  Paperless-Entität funktioniert er; als Kommando ist es `steuer ustva_report`.

## Die Bilder neu erzeugen

Die Aufnahmen entstehen ohne Fenstermanager-Werkzeuge: die App bringt über
[`@gjsify/devtools`](https://github.com/gjsify/gjsify) eine D-Bus-Steuerebene mit, deren
`Screenshot`-Methode das Fenster direkt aus GSK rendert.

1. Einmal bauen: `cd app && gjsify run build:app`.
2. App im Demo-Modus mit Steuerebene starten — die Ansicht kommt aus Umgebungsvariablen:

   ```bash
   cd app
   GJSIFY_DEVTOOLS=1 STEUER_DEMO=1 \
   STEUER_APP_ID=eu.jumplink.Steuererklaerung.Shots \
   STEUER_APP_VIEW=steuer STEUER_APP_TAB=euer \
   STEUER_APP_ENTITY=gbr STEUER_APP_YEAR=2025 \
   gjsify run start:app &
   ```

   `STEUER_APP_VIEW` sind die Nav-Ids (`home`, `review`, `transactions`, `rechnungen`, `zeiten`,
   `kontakte`, `auswertungen`, `fristen`, `steuer`, `projekte`, `vertraege`, `konten`, `settings`),
   `STEUER_APP_TAB` die Reiter der
   Hubs (`eingang`/`offen`/`alle` bzw. `erklaerung`/`assistent`/`euer`/`anlagen`/`ustva`/`steuerkonto`).
   Eine eigene `STEUER_APP_ID` erlaubt es, parallel zur normalen Instanz zu laufen.
3. Warten, bis die Steuerebene antwortet — **nie eine feste Wartezeit**, sondern `GetStatus`
   pollen —, dann Fenstergröße setzen und auslösen:

   ```bash
   BUS=eu.jumplink.Steuererklaerung.Shots
   OBJ=/eu/jumplink/Steuererklaerung/Shots/devtools
   until gdbus call --session -d $BUS -o $OBJ -m org.gjsify.Devtools.GetStatus; do sleep 1; done
   gdbus call --session -d $BUS -o $OBJ -m org.gjsify.Devtools.ResizeWindow 1280 860
   gdbus call --session -d $BUS -o $OBJ -m org.gjsify.Devtools.Screenshot 'window'   # PNG-Bytes
   ```

   `gdbus` gibt die Bytes als GVariant-Text aus; praktischer ist ein kurzes GJS-Skript, das den
   Rückgabewert per `Gio.File` wegschreibt.

Zwei Fallen, beide gemessen: Das Assistenten-Panel öffnet sich, sobald das Fenster den
Breakpoint bei 1180 px überschreitet — also **erst** die Größe setzen, dann den Stern in der
Kopfzeile per `ActivateWidget` schließen, dann auslösen. Und `pkill -f steuer-app` trifft die
eigene Shell mit; zum Beenden `ActivateAction 'app' 'quit'` verwenden.

Alle diese Aufnahmen erzeugt ein Skript von selbst: [`app/dev/metainfo-screenshots.sh`](../../app/dev/metainfo-screenshots.sh)
nimmt die Aufnahmen für Metainfo und Handbuch — 1000×700 auf dem Desktop, und dazu einen
**360-px-Durchlauf** (`mobile-*.png`), der jede überarbeitete Seite bei 360×760 zeigt: Beleg-Eingang,
Buchungen und Rechnungen, die Berichte-Tabelle, die kleinen Seiten (Zeit, Fristen, EÜR,
Einstellungen, Konten) und die vier Dialoge (Buchungs-Detail, Rechnungs-Detail, Beleg-verknüpfen,
Konto hinzufügen) über dieselben `STEUER_APP_*`-Haken wie die Liste oben. Englisch zuerst, jede
Aufnahme mit deutschem Zwilling (`-de.png`), Pass für Pass (`STEUER_SHOT_PASS=mobile` für nur
die Telefonreihe).

- [PDF-Kontoauszüge per FinTS ins DMS](fints-kontoauszuege.md)
- [macOS und Windows: Pakete, Geheimnisse, Grenzen](plattformen.md)
- [Telefon-Breite: Entwurf für 360 × 760](mobile-layout.md)
