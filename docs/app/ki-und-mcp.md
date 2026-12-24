# KI-Assistent und MCP-Server — zwei Schalter

> **In 0.1.0 gibt es nur den zweiten Schalter.** Der eingebaute KI-Assistent wird in dieser
> Version **nicht angeboten**: kein Panel, kein Stern, kein Schalter in den Einstellungen, und
> keine Aufgabe ruft im Hintergrund ein LLM. Entschieden wird das an einer Stelle,
> `ASSISTANT_OFFERED` in `app/src/core/config/assistant-offered.ts`. Der **MCP-Server** bleibt:
> Ein Assistent, den die Person selbst betreibt, darf sich weiterhin verbinden. Alles Weitere auf
> dieser Seite beschreibt den Stand, der mit 0.2 zurückkommt.

Die App kennt zwei voneinander unabhängige Wege, eine KI an die eigenen Zahlen zu lassen. Jeder hat
genau einen Schalter.

| Schalter | Wo er steht | Wo er gespeichert wird | Was er steuert |
|---|---|---|---|
| **Eingebauter KI-Assistent** | Einführung (Seite „KI-Assistent"), Einstellungen → Allgemein, Web: Einstellungen | Einstellungsdatei des Benutzers (`settings.json` → `aiAssistant`) | Stern/Panel in der App, Assistent-Tab und `/api/chat` im Web |
| **MCP-Server für externe Agenten** | Einstellungen → MCP, Web: Einstellungen | Manifest (`steuererklaerung.json` → `app.mcp`) | Welche Werkzeuge `steuer mcp` nach außen anbietet (Gruppen, Schreibzugriff) |

Ist der Assistent **eingeschaltet**, gibt es zusätzlich eine Wahl, *welcher* Assistent im Panel
sitzt — der eingebaute oder „lotsman". Das ist keine dritte Einwilligung, sondern eine Auswahl
innerhalb der ersten: [siehe unten](#der-zweite-assistent--lotsman).

## Warum der Assistent pro Benutzer gilt

Der Schalter ist eine **persönliche Einwilligung**: Wer ihn einschaltet, schickt Fragen und die zur
Antwort nötigen Daten an den eingerichteten KI-Anbieter. Das entscheidet die Person, nicht der
Datenbestand — ein Manifest kann in einem Projektordner liegen und von mehreren genutzt werden. Und
die Einführung fragt danach, **bevor** es überhaupt ein Manifest gibt.

Ältere Installationen haben im Manifest noch `app.assistant.enabled`. Dieser Wert gilt nur, solange
die Person selbst noch nie entschieden hat (`aiAssistant` nicht gesetzt). Wer den Assistenten dort
abgeschaltet hatte, behält ihn also aus; nichts wird migriert oder neu geschrieben. Sobald die Person
den Schalter umlegt, gilt ihre Entscheidung. Code: `app/src/core/config/assistant-preference.ts`
(`isAssistantEnabled`).

## Warum der MCP-Server im Manifest bleibt

`steuer mcp` ist ein eigener Prozess, den ein externer Client (Claude, Cursor, VS Code …) startet.
Er liest seine Freigaben aus dem Manifest des Arbeitsbereichs — dieselbe Datei, die auch CLI und
Web lesen. Änderungen greifen beim nächsten Start des MCP-Servers. Schreibende Werkzeuge sind ohne
`allowWrite` nie dabei; die Voreinstellung ist aus.

## Unabhängig voneinander

Der eingebaute Assistent braucht den MCP-Server nicht. Seine Werkzeuge laufen im selben Prozess:
die Zahlen des gewählten Jahres und, wenn Paperless eingerichtet ist, eine **lesende**
Belegsuche. Schreibwerkzeuge bekommt er nie; Vorschläge übernimmt nur ein Klick der Person. Wer den
MCP-Server abschaltet, nimmt dem eingebauten Assistenten also nichts weg — und umgekehrt.

## Der zweite Assistent — lotsman

**Einstellungen → Allgemein → KI-Assistent → Modus.** Die Auswahl hat zwei Werte; voreingestellt
ist **Eingebaut**, eine bestehende Installation ändert sich also nicht von selbst.

| Modus | Was im Panel läuft |
|---|---|
| **Eingebaut** (Voreinstellung) | wie bisher: die App ruft einen KI-Anbieter **im eigenen Prozess** auf |
| **lotsman** | die App startet einen **Coding-Agenten als eigenen Prozess** ([opencode](https://opencode.ai)) und spricht mit ihm über das [Agent Client Protocol](https://agentclientprotocol.com) |

Der Unterschied ist nicht das Modell, sondern **wer** arbeitet: ein Agent führt Werkzeuge aus,
fragt nach, arbeitet mehrschrittig. Darum ist die Wahl ausdrücklich und nicht automatisch.

**Ein Wechsel gilt beim nächsten Start.** Das Panel wird beim Öffnen des Fensters gebaut; die Zeile
sagt das selbst dazu. Solange der KI-Assistent aus ist, ist sie nicht bedienbar — es gibt dann
nichts auszuwählen.

**Welches opencode?** Zeile **Coding-Agent** direkt darunter (gilt ab dem nächsten Start, für das
Panel *und* die Einmal-Aufträge). Voreinstellung: **Mitgeliefertes opencode** mit eigener, isolierter
Konfiguration. Wer **Eigenes opencode (globale Konfiguration)** wählt, nutzt sein installiertes
opencode samt eigener Anmeldung und Modellen. Kostenlose Fremdmodelle lösen in beiden Fällen die Warnkarte aus. Fehlt die gewählte Variante, nimmt lotsman die andere und die App schreibt einen Hinweis;
gibt es gar keine, erscheint die Hinweisseite.

### Was lotsman hier bekommt — und was nicht

- **Kein Agent installiert, kein Panel.** Findet die App keinen opencode, zeigt sie eine
  Hinweisseite mit dem fehlenden Schritt, statt einen Chat vorzutäuschen.
- **Autonomie statt Nur-Lesen.** Der Agent erreicht die App über **ihren eigenen MCP-Server**. Wie
  viel er schreiben darf, bestimmt die Einstellung **Autonomie des Assistenten**
  (`assistant.autonomy`): *selbstständig* (Voreinstellung), *Schreiben bestätigen*, *nur
  lesen* oder *Ohne Rückfrage*. `mcp.allowWrite` gilt dafür **nicht** — es betrifft nur extern eingerichtete Clients
  (Claude, Cursor …), deren Konfiguration unverändert bleibt. `mcp.groups` begrenzt weiterhin
  nach Bereich. Vier Stufen ([ADR 0008](../adr/0008-assistant-autonomy-and-approvals.md)):
  das meiste läuft selbstständig (mit Sicherung und Änderungsprotokoll); `lock_period`,
  `cancel_outgoing_invoice`, `cancel_qonto_invoice`, `finalize_outgoing_invoice`, `finalize_qonto_invoice`,
  `send_qonto_invoice` und `request_submission` warten auf **Freigabe**; `submit_filing` und
  `sign_off_filing` sieht der Agent nie. Bei *Schreiben bestätigen* wartet jedes Schreiben auf
  Freigabe. Bei *Ohne Rückfrage* laufen auch die Schritte der Freigabe-Stufe sofort (mit Sicherung
  und Änderungsprotokoll); **bei dir bleiben auf jeder Stufe** die Übermittlung an ELSTER
  (`request_submission`, die App fragt die PIN), deine Passwörter, PINs und Schlüssel, die
  Einstellung der Autonomie selbst und die Bankabfrage mit ihrer TAN.
- **Freigaben.** Eine Anfrage erscheint in der App (Hinweis „Der Assistent bittet um Freigabe“)
  oder im Terminal: `steuer list_approval_requests --status pending`, `get_approval_request --id …` und
  `decide_approval_request --id … --decision approved|rejected`. Sie verfällt nach 24 Stunden. Eine **Übermittlung an ELSTER** löst der Agent nur aus (`request_submission`); die
  App zeigt die Zusammenfassung, fragt die Zertifikats-PIN selbst und sendet. Die PIN sieht der
  Agent nie. `decide_approval_request` läuft nur an einem echten Terminal und fragt dort nach, `--yes` ersetzt das nicht,
  damit der Agent seine eigene Anfrage nicht über eine Shell freigeben kann.
- **Eigenes Datenverzeichnis.** lotsman schreibt seine Sitzungen **nicht** nach
  `$XDG_DATA_HOME/lotsman`, sondern in ein Unterverzeichnis des Datenverzeichnisses *dieser* App
  (`assistant-agent`, Modus `0700`). Ein Sitzungsprotokoll enthält den Text von Gesprächen über
  Steuerdaten; es gehört zu diesen Daten und nicht in die Historie eines anderen Programms.
- **Rückfragen: ablehnen oder fragen, nie von selbst erlauben.** Will der Agent löschen,
  verschieben, bearbeiten, schreiben oder einen Befehl ausführen, wird **abgelehnt** — der lesende
  MCP-Server könnte es ohnehin nicht, und eine Ablehnung ist die ehrliche Antwort darauf. Alles
  andere wird **gefragt**. Es gibt keine Antwort, die etwas zusätzlich erlaubt.
  `fetch` ist bewusst nicht abgelehnt: so sieht der Agent einen Gesetzestext oder eine
  BMF-Seite nach. Die URL steht in der Rückfrage.
- **Kostenlose Fremdmodelle: warnen statt sperren.** Zum Ausprobieren darf auch ein kostenloses
  Modell antworten. Solange eines ausgewählt ist, steht über dem Eingabefeld eine **Warnkarte**
  (lotsmans): der Anbieter kann speichern und damit trainieren, was gesendet wird. Die Modellwahl
  bleibt die der Person; umgeschaltet wird nie. Das Panel übergibt dafür bewusst keine Modellregel.
  **Einmal-Aufträge** (Hintergrund, ohne Person davor) behalten die harte Regel
  (`denyFreeHostedModels`, fail-closed): niemand läge vor der Karte, die sie lesen könnte. Die
  Rückfrage-Logik hat damit nichts zu tun; sie sieht Werkzeugaufrufe und kann ein Modell gar nicht
  erkennen. Ist noch kein Anbieter verbunden, bietet das Panel die Anmeldung bei **jedem Anbieter
  an, den lotsman unterstützt** (`providerOnboarding` an).
- **opencode fehlt?** Ohne mitgeliefertes und ohne eigenes opencode zeigt die Hinweisseite den Knopf
  **opencode installieren (… MB)**. Nach einer Rückfrage mit Größe und Quelle lädt die App genau
  die in lotsman festgelegte Version (Prüfsumme und Größe werden vor dem Entpacken geprüft) in ihren
  eigenen Datenordner; sonst wird nichts geändert. Nur Linux (x86_64, aarch64); anderswo bleibt
  die Anleitung.

Technisch: die Pakete `@lotsman/*` kommen von npm; ein Entwicklungs-Link auf einen lokalen Checkout
ist optional — [lotsman einbinden](lotsman-entwicklung.md).
