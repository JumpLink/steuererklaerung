# KI-Assistent und MCP-Server — zwei Schalter

> **Bis 0.1.9 gibt es nur den zweiten Schalter.** Der KI-Assistent war in diesen Versionen nicht
> dabei: kein Panel, kein Stern, kein Schalter. Ob eine Version ihn anbietet, steht an einer Stelle:
> `ASSISTANT_OFFERED` in `app/src/core/config/assistant-offered.ts`.

Die App kennt zwei voneinander unabhängige Wege, eine KI an die eigenen Zahlen zu lassen. Jeder hat
genau einen Schalter.

| Schalter | Wo er steht | Wo er gespeichert wird | Was er steuert |
|---|---|---|---|
| **KI-Assistent** | Einführung (Seite „KI-Assistent"), Einstellungen → Allgemein, Web: Einstellungen | Einstellungsdatei des Benutzers (`settings.json` → `aiAssistant`) | Stern/Panel in der App, Assistent-Tab und `/api/chat` im Web |
| **MCP-Server für externe Agenten** | Einstellungen → MCP, Web: Einstellungen | Manifest (`steuererklaerung.json` → `app.mcp`) | Welche Werkzeuge `steuer mcp` nach außen anbietet (Gruppen, Schreibzugriff) |

Beide sind unabhängig voneinander. Der Assistent ist aus, bis du ihn selbst einschaltest.

## Warum der Assistent pro Benutzer gilt

Der Schalter ist eine **persönliche Einwilligung**: Wer ihn einschaltet, schickt Fragen und die zur
Antwort nötigen Daten an den KI-Anbieter, den sie ausgewählt hat. Das entscheidet die Person, nicht der
Datenbestand — ein Manifest kann in einem Projektordner liegen und von mehreren genutzt werden. Und
die Einführung fragt danach, **bevor** es überhaupt ein Manifest gibt.

Es zählt nur ein ausdrückliches Ja (`aiAssistant: true`). Das ältere `app.assistant.enabled` im Manifest
schaltet nichts ein. Code: `app/src/core/config/assistant-preference.ts` (`isAssistantEnabled`). Vor dem Ja
wird nichts gesucht, nichts geladen und nichts gestartet.

## Warum der MCP-Server im Manifest bleibt

`steuer mcp` ist ein eigener Prozess, den ein externer Client (Claude, Cursor, VS Code …) startet.
Er liest seine Freigaben aus dem Manifest des Arbeitsbereichs — dieselbe Datei, die auch CLI und
Web lesen. Änderungen greifen beim nächsten Start des MCP-Servers. Schreibende Werkzeuge sind ohne
`allowWrite` nie dabei; die Voreinstellung ist aus.

## Der KI-Assistent

Du fragst in eigenen Worten („Welche Rechnungen sind offen?“) und kannst ihn Dinge eintragen lassen. Er ist
freiwillig: Alles, was er kann, geht auch von Hand.

### Was du beim ersten Mal siehst

1. **Einschalten**: in der Einführung oder unter Einstellungen → Allgemein → KI-Assistent. „Was wird gesendet?“
   erklärt vorher, welche Daten das Haus verlassen.
2. **Panel öffnen** (Stern in der Kopfzeile). Dann gibt es drei Fälle:
   - **Du hast schon einen Agenten** auf dem Computer, zum Beispiel Claude Code oder OpenCode: Die App nimmt
     ihn, mit der Anmeldung, die er schon hat. Bei mehreren wählst du im neuen Chat einen aus. Im Flatpak sieht
     die App diese Programme nicht.
   - **Du hast keinen**: Das Panel bietet OpenCode an. Ein Knopf lädt es herunter (etwa 115 MB, von
     `registry.npmjs.org`) und legt es in den Ordner dieser App. Im Flatpak ist es schon dabei.
   - **OpenCode hat noch keinen Anbieter**: Das Panel bittet dich, einen zu verbinden, mit einem Login im Browser
     oder einem API-Schlüssel. Du brauchst dort ein Konto, und es kann Geld kosten. Die kostenlosen Modelle von
     OpenCode nutzt diese App nicht. Läuft auf deinem Computer ein lokales Modell (etwa mit Ollama), findet
     OpenCode es, und der Chat beginnt damit. Einen Anbieter brauchst du dann nicht. Stelle dort genug Kontext ein:
     Schon die erste Nachricht hat mit den Funktionen der App etwa 10.000 Token.

Später erreichst du die Anbieter über das Menü im Panel oder Einstellungen → Assistent → KI-Anbieter.

### Was er darf

Der Assistent hat nur die Funktionen dieser App. Er kann keine anderen Dateien lesen, keine Programme starten und
keine Webseiten öffnen, egal welcher Agent dahintersteht. Wie viel er ändern darf, stellst du unter
Einstellungen → Assistent → **Darf Dinge ändern** ein:

| Auswahl | Was passiert |
|---|---|
| **Nur vor großen Schritten fragen** (Voreinstellung) | Er trägt ein und ändert ohne Rückfrage. Vor großen Schritten wartet er auf deine Freigabe in der App |
| **Vor jeder Änderung fragen** | Er fragt im Chat vor jeder Änderung, bei großen Schritten in der App |
| **Nur lesen** | Er ändert nichts |
| **Nie fragen** | Auch große Schritte laufen ohne Rückfrage |

**Große Schritte** sind: eine Rechnung festschreiben, senden oder stornieren, einen Beleg löschen, einen Zeitraum
abschließen. Vor der ersten Änderung eines Gesprächs macht die App eine Sicherung, und jede Änderung steht im
Änderungsprotokoll ([backup.md](backup.md)).

**Immer bei dir** bleiben, auf jeder Stufe: die Abgabe an ELSTER mit deiner PIN, deine Passwörter und Schlüssel,
der Bankabruf mit TAN und diese Einstellung selbst. Der Assistent kann eine Abgabe nur vorbereiten und dich darum
bitten; die App zeigt dir dann die Zusammenfassung, fragt die PIN und sendet.

Eine geänderte Auswahl gilt ab dem nächsten Start der App. Einzelheiten:
[ADR 0008](../adr/0008-assistant-autonomy-and-approvals.md).

**Freigaben** erscheinen als Hinweis in der App („Der Assistent bittet um Freigabe“) oder im Terminal:
`steuer list_approval_requests --status pending`, `get_approval_request --id …`,
`decide_approval_request --id … --decision approved|rejected`. Nach 24 Stunden verfallen sie.

### Was gesendet wird

Deine Frage und das, was der Assistent für die Antwort in der App nachsieht: Buchungen, Rechnungen, Texte von
Belegen, Zahlen deiner Steuererklärung. Darin können Namen, Adressen, Konto- und Steuernummern stehen. Es geht an den
Anbieter, den du ausgewählt hast, und an niemanden sonst. Bevor du fragst, wird nichts gesendet. Mehr dazu in der
[Datenschutzseite](../privacy.de.md), Abschnitt 5.

Mit jeder Nachricht geht auch die Liste der Funktionen an den Anbieter, die der Assistent gerade benutzen kann. Sie
zählt bei Anbietern mit, die nach Menge abrechnen. Darum beginnt ein Gespräch mit wenigen: denen für den Alltag und
für das, was du eingerichtet hast. Die übrigen kennt der Assistent und schaltet sie ein, wenn du danach fragst. Bei
manchen Agenten geht das nicht mitten im Gespräch. Dann bittet er dich, ein neues zu beginnen. Bereiche, die er nie
benutzen soll, schaltest du unter Einstellungen → MCP-Tool-Gruppen ab.

### Gespräche

Sie liegen im Datenordner dieser App (`assistant-agent`, nur für dich lesbar) und gehören zu den Sicherungen. Im
Panel oder unter Einstellungen → Assistent → **Gespräche** kannst du sie lesen und löschen. Ein Gespräch aus einer
früheren Version kannst du lesen, aber nicht weiterführen: Es lief noch ohne die Grenzen von oben. Beginne dafür
ein neues.

### KI-Aufgaben ohne Chat

Rechnungsfelder auslesen, Belege einordnen und Angaben prüfen nutzen denselben Agenten und denselben Anbieter wie
der Chat, ohne Werkzeuge. Kostenlose fremde Modelle sind dort immer gesperrt. Ist der Assistent aus, ruft auch
keine dieser Aufgaben eine KI.

### Der ältere Assistent

Wer in `settings.json` `"aiEngine": "builtin"` stehen hat, behält das ältere Panel, das einen Anbieter im eigenen
Prozess aufruft (`LLM_PROVIDER=claude` oder `scaleway`). Der Bereich „Assistent“ in der Web-Oberfläche nutzt noch
seinen Code. Er soll später wegfallen ([ADR 0002](../adr/0002-all-ai-through-lotsman-and-opencode.md)).

Für die Entwicklung: [lotsman einbinden](lotsman-entwicklung.md).
