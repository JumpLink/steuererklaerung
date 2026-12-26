# lotsman einbinden

Das Assistenten-Panel (siehe [KI-Assistent und MCP-Server](ki-und-mcp.md#der-ki-assistent))
nutzt die Pakete `@lotsman/core`, `@lotsman/session` und `@lotsman/widget` aus
[JumpLink/lotsman](https://github.com/JumpLink/lotsman). Sie sind auf npm veröffentlicht
(`@lotsman/{acp,session,core,widget}` ab 0.2.0, aktuell 0.9.2).

## Standard: aus der Registry

`app/package.json` führt die drei Pakete als `^0.9.2`, `gjsify-lock.json` hält die Registry-Einträge
(einschließlich des transitiven `@lotsman/acp`). Es braucht nichts Besonderes:

```bash
gjsify install --immutable
gjsify run check
```

Die CI macht genau das — kein lotsman-Checkout, kein Link, kein gepinnter Commit. Eine neue
lotsman-Version hebt man wie jede andere Abhängigkeit an (Versionsangabe ändern, `gjsify install`,
Sperrdatei mit committen).

## Was die App von lotsman benutzt

| Stelle | Wozu |
|---|---|
| `EmbeddedChat` (`lotsman-panel.ts`) | Panel samt Agentensuche, Download von OpenCode, Anbieter verbinden und Fragen. Nichts davon baut die App selbst |
| `limits: { tools: 'host-only', dir }` | Jeder Agent bekommt nur die Werkzeuge dieser App ([lotsman ADR 0062](https://github.com/JumpLink/lotsman/blob/main/docs/adr/0062-a-hosts-limits-for-every-agent.md)). Kostenlose Modelle von OpenCode antworten darunter nicht |
| `gate`, `hostConfirmed`, `unasked`, `confirmTool` | die Stufen aus [ADR 0008](../adr/0008-assistant-autonomy-and-approvals.md), aus `lotsman-embed.ts` und `write-tiers.ts` |
| `toolPresenter` | die Sätze über den Werkzeugen, aus `tool-words.ts`. Ein neues schreibendes Werkzeug ohne Satz lässt einen Test scheitern |
| `runJob` (`opencode-provider.ts`) | Aufträge ohne Chat: gleicher Agent, gleiche Anmeldung, gleiche Grenzen, dazu `denyFreeHostedModels` |

## Mit welchen Werkzeugen ein Gespräch beginnt

Ein Agent schickt Name, Beschreibung und Eingabe jedes Werkzeugs mit jeder Nachricht an das Modell. Alle zusammen
sind 277 KB, etwa 70.000 Token. Der Server des Assistenten (`STEUER_ASSISTANT=1`) beginnt darum mit den Listen in
`core/actions/assistant/start-tools.ts`, ausgesucht nach dem, was eingerichtet ist. `open_tools`
(`frontends/mcp/open-tools.ts`) zeigt die übrigen nach Bereichen und schaltet sie mit Namen ein. Es ruft nichts
auf: Jedes Werkzeug läuft weiter unter seinem eigenen Namen durch Stufen, Freigaben und Änderungsprotokoll.

- `tests/unit/assistant/start-size.test.ts` hält die Größe. Ein neues Werkzeug gehört nur in die Startlisten, wenn
  man es in den meisten Wochen braucht. Sonst findet der Assistent es über seinen Bereich und den **ersten Satz**
  seiner Beschreibung; der muss sagen, was es tut.
- Ob ein Agent mitten im Gespräch neue Werkzeuge annimmt (`tools/list_changed`), prüft der Server: Holt der Agent
  die Liste nicht neu, stehen die gewünschten Werkzeuge in `assistant-tools.json` und sind im nächsten Gespräch da.
- Fremde Agenten am MCP-Server bekommen weiter die ganze Liste.

## Mit einem echten Agenten ausprobieren

```bash
bash app/dev/try-assistant.sh            # --build baut die App vorher neu
```

Startet die App mit den Demodaten und einem leeren Datenordner, der beim Schließen verschwindet. Agenten wie Claude
Code und Pi bringen ihre Anmeldung mit, weil das Home das echte bleibt. OpenCode hat seine im Datenordner und fragt
hier deshalb nach einem Anbieter. Deine Bücher, Einstellungen, Schlüssel und `.env` liest die App dabei nicht. Was du
fragst, geht mit den Demodaten an den Anbieter des Agenten.

1. Einstellungen → KI-Assistent einschalten, Panel über den Stern öffnen, den Agenten im neuen Chat auswählen.
2. „Leg für die GbR ein Projekt namens Probe an.“ `add_project` gehört nicht zu den ersten Werkzeugen. Im Chat steht
   „Eine passende Funktion suchen“, danach „Projekt hinzufügen“.
3. Fenster schließen. Das Skript nennt die ausgeführten Änderungen. Steht dort `add_project  ok` und darunter „none“,
   hat der Agent das Werkzeug im selben Chat angenommen. Steht der Agent in der zweiten Liste, kann er es nicht.

Die Übersetzungen des Panels stehen in lotsmans `de.po`; `dev/i18n.sh compile` legt sie als `lotsman.mo`
neben den Katalog der App, und `lotsman-panel.ts` nennt dem Panel diesen Ordner mit `initWidgetI18n`.

## Optional: unveröffentlichte lotsman-Änderungen testen

```bash
git clone https://github.com/JumpLink/lotsman.git        # z. B. neben dieses Repo
cd lotsman && gjsify install                             # NICHT optional, siehe unten
cd ../steuererklaerung
gjsify link ../lotsman                                   # --dry-run zeigt vorher, was passiert
gjsify install                                         # ohne --immutable
gjsify run check
```

`gjsify link` legt `.gjsify-link.json` an (gitignoriert, absoluter Pfad) und setzt Symlinks in
`node_modules/@lotsman/*`.

**Vor dem Commit entlinken.** `gjsify install --immutable` verweigert den Dienst, solange
`.gjsify-link.json` existiert. Also `gjsify unlink`, dann `gjsify install --immutable`; stehen
danach noch Symlinks in `node_modules/@lotsman/`, `node_modules` löschen und neu installieren (die
Installation weigert sich, ein Verzeichnis zu überschreiben, das auf einen Quellbaum zeigt).
Die Sperrdatei darf sich durch den Link nicht ändern — sie gehört zur Registry-Variante.

### Stolpersteine nur mit Link

1. **`gjsify install` im lotsman-Checkout ist Pflicht.** Die verlinkten Pakete hängen an
   `@lotsman/acp`, das dieses Repo nicht deklariert und `gjsify link` deshalb nicht verlinkt; es wird
   über den Symlink hinweg in lotsmans eigenem `node_modules` aufgelöst. Ohne das scheitert
   `gjsify run check` mit **TS2307** auf eine Datei in einem *anderen* Repository.
2. **`preserveSymlinks` in `app/tsconfig.json`** bleibt für diesen Weg stehen: TypeScript löst
   Importe sonst über den Realpath auf, die `@girs/*` aus dem lotsman-Checkout kämen zusätzlich zu den
   eigenen ins Programm (zwei Deklarationen derselben GTK-Klassen, `TS2300`/`TS2717`/`TS2308`).
   Die Registry-Variante braucht es nicht — dort ist `gjsify run check` auch ohne grün, weil die
   `@girs/*`-`peerDependencies` von `@lotsman/widget` auf die Kopie des Hosts auflösen.
3. **Der Link ersetzt die Registry-Auflösung**, die Sperrdatei bleibt dabei unverändert.

## Flatpak

Das Flatpak `eu.jumplink.Steuererklaerung` (Manifest `eu.jumplink.Steuererklaerung.json`, erzeugt aus
dem `gjsify.flatpak`-Abschnitt der Wurzel-`package.json`; Offline-Quellen in `gjsify-sources.json`)
bringt OpenCode **im** Sandkasten mit. Das Modul dafür schreibt `gjsify run flatpak:opencode`
(`app/dev/flatpak-opencode.ts`) aus `flatpakAgentModule()` von `@lotsman/core`; nach jeder neuen
lotsman-Version einmal laufen lassen und mit committen. Drei Regeln, an denen OpenCode sonst zerbricht:

- Das Modul steht **als letztes** im Manifest. Ein Modul danach würde mit aufgeräumt und verkleinert.
- **Kein `strip`** über das Programm: Es trägt seinen eigenen Code am Ende der Datei.
- **Keine getrennten Sprachpakete** (`separate-locales: false`) im einzelnen `.flatpak` der Releases, sonst
  fehlen dort die Übersetzungen.

Die Release-Pipeline startet das eingebaute OpenCode einmal und prüft die Übersetzungen, bevor sie das
Bundle veröffentlicht.

Gebaut wird mit `build-aux/gjsify.gjs.mjs`, einer Kopie von `node_modules/@gjsify/cli/dist/cli.gjs.mjs`. Nach jeder
neuen gjsify-Version neu kopieren; die CI vergleicht beide.

`finish-args`, je mit Grund:

| Argument | Grund |
|---|---|
| `--share=network` | Qonto, Paperless, Mail, KI-Anbieter |
| `--share=ipc` | X11-Shared-Memory (GTK) |
| `--socket=wayland`, `--socket=fallback-x11` | Fenster |
| `--device=dri` | GPU-Rendering |
| `--talk-name=org.freedesktop.secrets` | libsecret: ELSTER-PIN und Mail-Passwort |
| `--env=GJSIFY_LOCALE_DIR=/app/share/locale` | Übersetzungen |

Bewusst **nicht** gesetzt: `--filesystem=*` und `--talk-name=org.freedesktop.Flatpak`. Dateien
laufen über den FileChooser-Portal (`Gtk.FileDialog`/`FileLauncher`), Benachrichtigungen über den
Portal.

Grenzen im Flatpak:

- Agenten, die auf dem Computer installiert sind, sieht die App im Flatpak nicht (dafür bräuchte sie Zugriff
  auf den Host). Dort arbeitet immer das mitgebrachte OpenCode; einen Anbieter verbindet die Person im Panel.
- Pfade außerhalb der eigenen XDG-Ordner (`.env` über `DOTENV_CONFIG_PATH`, cwd-relative
  `steuererklaerung.json`, Belegordner, `~/Downloads`) sind unsichtbar; Dateien kommen nur über den
  Dateiauswahl-Portal herein.
- ERiC steckt nur im Release-Bundle (`.flatpak` an den GitHub-Releases), nicht im Flathub-Build:
  die Release-Pipeline holt es mit dem Deploy-Key aus dem privaten Repo und ergänzt es im
  abgeleiteten Manifest (Herstellerlizenz § 4 Abs. 1). Ohne Secret (Forks) bleibt es draußen; dann
  hilft nur ein eigenes ERiC, und `ERIC_HOME` muss im Sandkasten sichtbar sein.
- Externe Clients starten den MCP-Server mit `flatpak run … mcp`. Das Panel startet ihn direkt, denn es läuft
  schon im Sandkasten, und dort gibt es kein `flatpak`.

## Andere Pakete

`.deb`, `.rpm`, AppImage, macOS und Windows bringen kein OpenCode mit. Die App nimmt zuerst einen Agenten, den
die Person schon hat, und bietet sonst den Download an (lotsman prüft Größe und Prüfsumme und legt ihn in den
Ordner der App). Auf macOS und Windows ist das noch nicht ausprobiert.
