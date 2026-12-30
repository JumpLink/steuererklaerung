# macOS und Windows

Neben Linux (deb, rpm, AppImage, Flatpak) baut `gjsify ship` die App auch für macOS und Windows.
Beide Pakete tragen das **Node-Bundle** (`build:app:node`) auf node-gi samt GTK-Laufzeit, nicht das
GJS-Bundle. In `ci.yml` entstehen beide unsigniert auf Linux (`ship-macos-windows`). Für ein Release
baut `release.yml` Windows auf Linux (`package-windows`) und macOS komplett auf macOS
(`package-macos`): Ein Build mit ERiC darf den Job nicht als Artifact verlassen, und Signieren geht
nur auf einem Mac.

| Artefakt | Inhalt |
|---|---|
| `steuererklaerung-<version>-1.arm64.dmg` | Disk-Image für Apple Silicon, der Haupt-Download |
| `steuererklaerung-<version>-1.macos.arm64.zip` | dieselbe `.app` als Zip |
| `steuererklaerung-<version>-1.windows.x64.zip` | Programmverzeichnis |
| `steuererklaerung-<version>-1.x64.msi` | Windows-Installer |

Neben jedem Artefakt liegt `<artefakt>.gjsify-release.json` mit Prüfsumme und Herkunft.

Für Intel-Macs gibt es seit 0.2.0 kein Paket mehr: gjsify liefert dafür keine Laufzeit mehr
(gjsify ADR 0161). 0.1.9 bleibt dort die letzte Version.

Die macOS-Pakete eines Releases sind mit einer Developer ID signiert und von Apple notarisiert. Die
Windows-Pakete sind unsigniert.

Bis einschließlich 0.1.6 fehlte den macOS- und Windows-Paketen die GTK-Laufzeit: `gjsify ship` konnte
sie beim Bau auf Linux nicht holen und schrieb die Pakete trotzdem. Die App startete nur auf einem Mac
mit Homebrew-GTK und beendete sich sonst sofort. Behoben in gjsify#2386; seither prüfen `ci.yml` und
`release.yml` jedes Paket auf die GTK-Laufzeit und das Adwaita-Icon-Theme.

## macOS: erster Start

Das `.dmg` öffnen und die App nach „Programme" ziehen. Die signierten Pakete startet Gatekeeper
ohne Rückfrage.

Unsignierte Pakete (ältere Releases und die aus `ci.yml`) startet Gatekeeper nach einem Download im
Browser nicht: Es erscheint „„Steuererklärung“ nicht geöffnet", und jeder weitere Start endet sofort
ohne Meldung. Nach dem Entpacken und Verschieben nach „Programme" hebt dieser Befehl die Sperre auf:

```sh
xattr -dr com.apple.quarantine /Applications/Steuererklärung.app
```

## Linux: Prozessoren

Flatpak, deb und rpm gibt es für x86_64 und arm64, etwa für Linux-Telefone. AppImage und das Archiv für
FlatPark gibt es nur für x86_64. Welche nativen Teile (`libgjsifysqlite.so`, `libgjsifyhttpsoupbridge.so`) in
ein deb oder rpm kommen, steht je Prozessor in `gjsify.ship.bundledTypelibs` (`linux-x64`, `linux-arm64`).
`release.yml` baut und startet jedes Paket auf einem Runner mit demselben Prozessor.

Auf arm64 fehlt ERiC (siehe „Bekannte Grenzen"): Die App erzeugt und prüft das XML, sendet aber nicht selbst.
Als Nebengerät schickt sie die Steuererklärung über das Hauptgerät ab.

## Linux: deb und rpm

Beide setzen GJS ≥ 1.86 voraus (`minGjsVersion` bleibt, GJS wird nicht mitgeliefert).

| Paket | Datenbank-Bibliothek | Läuft auf |
|---|---|---|
| rpm | Systempaket `sqlite-libs` (Abhängigkeit des rpm) | Fedora 43+ |
| deb | Systempaket `libsqlite3-0` (Abhängigkeit des deb) | Ubuntu ≥ 26.04 und jede Distribution mit GJS ≥ 1.86 |

Der Speicher läuft über `@gjsify/sqlite-native`. Dessen Bibliothek (`libgjsifysqlite.so`) und
Typelib liegen in beiden Paketen unter `/usr/lib/steuererklaerung/gi`; sie linkt dynamisch gegen
die System-`libsqlite3`. Das deb hängt zusätzlich von `gir1.2-freedesktop` ab.

Debian stable (trixie, GJS 1.82) ist ausgeschlossen, bis eine Debian-Version GJS ≥ 1.86 liefert.

## Was vor einem Release geprüft wird

`release.yml` startet jedes Paket mit `app/dev/prove-package.sh`, bevor es angehängt wird: „Befehl" heißt
Version stimmt, Datenbank wird angelegt und gelesen, der MCP-Server listet Werkzeuge; „Fenster" heißt, die
App startet auf einem unsichtbaren Bildschirm und antwortet.

| Paket | Wo | Befehl | Fenster |
|---|---|---|---|
| rpm (x86_64, arm64) | installiert auf einem leeren Fedora 44 | ja | ja |
| deb (x86_64, arm64) | installiert auf einem leeren Ubuntu 26.04 | ja | ja |
| AppImage | Fedora 44 mit den Abhängigkeiten des rpm, ohne das rpm | ja | ja |
| Flatpak (x86_64, arm64) | die fertige Datei, installiert | ja | ja |
| macOS (zip und dmg, arm64) | Apple Silicon | ja | nein |
| Windows (zip und msi) | Windows-Runner, dieselben Pakete **ohne ERiC** | ja | nein |

Ein Paket mit ERiC verlässt seinen Job nicht (siehe Kopf von `release.yml`), darum läuft der Test im
selben Job. Windows-Pakete entstehen auf Linux und laufen dort nicht; dafür packt `package-windows` sie
zusätzlich ohne ERiC, und `prove-windows` startet diese.

Bis alles bestanden ist, bleibt das Release ein Entwurf, den nur sieht, wer Schreibrechte am Repo hat.
`publish` veröffentlicht es als letzter Schritt. Schlägt etwas fehl, bleibt der Entwurf liegen: Lag es am
Runner oder am Netz, genügt „Re-run failed jobs". Liegt es am Code, den Entwurf und den Tag löschen, den
Fehler beheben und neu taggen.

## Datenbank

Das Node-Bundle nutzt `node:sqlite` direkt. Unter GJS liefert `@gjsify/sqlite-native` dasselbe Modul über die System-`libsqlite3`.

## Geheimnisse

Ein Interface (`app/src/core/secrets/store.ts`), ein Backend je System:

| System | Ablage | Hinweis |
|---|---|---|
| Linux | libsecret / `secret-tool` | wie bisher |
| macOS | Schlüsselbund über `security` | das Geheimnis läuft über stdin, nie über argv |
| Windows | DPAPI, Blobs in `secrets.dpapi.json` im Konfigurationsordner (Modus 0600) | **Jedes Programm, das als dieser Benutzer läuft, kann sie entschlüsseln.** Auf echtem Windows noch ungetestet. |

Fehlt das Programm, fragt die App jedes Mal nach. Es gibt keinen Klartext-Fallback; die Texte im
Absenden-Dialog und in Konten sagen, wo ein Geheimnis liegt.

## Getestet

macOS 27 auf Apple Silicon, lokal gebautes `.app` mit GTK-Laufzeit (Oktober 2026), gesteuert über
`GJSIFY_DEVTOOLS`:

- Erststart ohne Konfiguration, Einführung, Einrichtungsassistent bis „Einrichtung abschließen"
- alle Ansichten mit Demodaten, „Eigene Daten verwenden" samt Neustart
- „Jetzt sichern", Beenden, zweiter Start mit eigenen Daten
- alle Bibliotheken aus dem Paket, keine aus Homebrew

Windows 11 x64 in einer VM, Build von 0.1.0 (Oktober 2026):

- MSI-Installation, Start über das Startmenü, portables Zip, deutsche Oberfläche
- „Jetzt sichern" in der Oberfläche und `steuererklaerung.cmd --internal-backup manual`
- ERiC 44.3.6.0 aus dem Benutzerordner: Status „verfügbar"
- MCP über stdio: `tools/list` liefert alle Werkzeuge

Noch nicht geprüft: der Datenschutz-Dialog vor dem Absenden (braucht eine Hersteller-ID), eine
echte Übermittlung, DPAPI; unter macOS ERiC, der Schlüsselbund und die Übersetzungen von GTK
selbst, die GTK noch unter dem Homebrew-Pfad sucht.

## Bekannte Grenzen

- **ELSTER nur auf x86_64 bzw. Universal-macOS.** ERiC gibt es für Linux x86_64, Windows x64 und
  macOS (Universal, `packages/eric/src/platform.ts`). Auf anderen Architekturen (z. B. Linux oder
  Windows auf ARM) meldet die ERiC-Einrichtung „unsupported platform".
