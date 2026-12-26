# Sicherung und Wiederherstellung

Die App hält alles lokal: die Konfiguration (`steuererklaerung.json`), den Buchungsspeicher
(`transactions-data/` mit `ledger.db`) und heruntergeladene Rechnungen (`invoices/`). Eine Sicherung
kopiert genau das in einen eigenen Ordner. Code: `app/src/core/actions/backup.ts`.

## Sichern

- **App:** Einstellungen → **Sicherung** → „Jetzt sichern". Dort stehen auch Zeitpunkt und Ort der
  letzten Sicherung, der Sicherungsordner und wie viele Sicherungen behalten werden (Standard 10).
- **CLI:** `steuer create_backup [--root <ordner>] [--keep <n>] [--encrypt]` und `steuer list_backups`.
- **Automatisch:** bevor eine Migration die Konfiguration umschreibt (`config_migrate`, oder ein
  Speichern, das ein älteres Manifest auf die aktuelle Schema-Version hebt). Schlägt diese Sicherung fehl, bricht die Migration ab.
- **Assistent:** vor der ersten Änderung einer Assistenten-Sitzung, einmal je Sitzung. Schlägt sie fehl, macht der Assistent in dieser Sitzung keine Änderung — ohne Sicherung gibt es keine Ausnahme.

Die App sichert im Hintergrund: „Jetzt sichern" startet einen Kindprozess
(`<app> --internal-backup manual`, `app/src/frontends/desktop/background-backup.ts`), das Fenster
bleibt bedienbar, der Knopf ist gesperrt und zeigt einen Spinner, bis eine Meldung Erfolg oder
Fehler nennt. Die CLI sichert weiterhin synchron. `--internal-backup` ist ein internes Protokoll
und kein Kommando — zum Tippen ist `steuer create_backup` da.

Es läuft immer nur eine Sicherung: CLI, App und die Sicherung vor einer Migration nehmen dieselbe
Sperre `$XDG_DATA_HOME/steuererklaerung/backup.lock` (Prozess-ID, Startzeit, Anlass). Ein zweiter
Lauf bricht mit „Es läuft bereits eine Sicherung …" ab. Eine Sperre, deren Prozess nicht mehr
läuft (abgestürzt, beendet), wird beim nächsten Lauf übernommen.

Standardordner: `$XDG_DATA_HOME/eu.jumplink.Steuererklaerung/backups` (meist
`~/.local/share/eu.jumplink.Steuererklaerung/backups`). Ein eigener Ordner wird in den
Einstellungen gewählt; er darf nicht innerhalb von `transactions-data/` oder `invoices/` liegen.

### Was eine Sicherung enthält

Jede Sicherung ist ein Ordner `<Zeitstempel>/` (Rechte 0700, Dateien 0600 — sie enthält dieselben
Steuernummern und Bankdaten wie das Original):

| Pfad in der Sicherung | Herkunft |
|---|---|
| `config/` | das Manifest (unter dem Namen, unter dem es gefunden wurde — auch `buchhaltung.json`), alte Einzel-Konfigurationen und `*.json.bak-*` |
| `invoices/` | `invoices/` neben dem Manifest |
| `transactions-data/` | der Buchungsspeicher; jede SQLite-Datenbank als konsistenter Schnappschuss (`VACUUM INTO`, geprüft mit `PRAGMA integrity_check`) |
| `ledger.db` | nur wenn `LEDGER_DB_PATH` außerhalb des Speichers liegt |
| `assistant-changes.ndjson` | das Änderungsprotokoll des Assistenten aus dem Datenverzeichnis (falls vorhanden): Zeit, Sitzung, Werkzeug, Ergebnis und die Namen der Felder — keine Werte |
| `assistant/` | die Gespräche mit dem Assistenten (falls vorhanden). Die Anmeldung beim KI-Anbieter ist **nicht** dabei |
| `backup.json` | Zeitpunkt, Anlass (`manual`, `before-migration`), Quellpfade, Dateiliste |

**Nicht** gesichert: `.env` (Zugangsdaten gehören in einen Passwortmanager), `fints-data/`,
ERiC und die erzeugten ELSTER-XML-Dateien.

Eine unterbrochene Sicherung bleibt als `<Zeitstempel>.partial` liegen und zählt nicht. Beim Aufräumen
löscht die App nur Ordner mit ihrer eigenen `backup.json`, nie andere Dateien im Sicherungsordner.

## Verschlüsselte Sicherungen

Mit einem **Archivschlüssel** schreibt jeder Sicherungsweg (CLI, „Jetzt sichern", Hintergrund-
sicherung, vor einer Migration, vor einer Assistenten-Sitzung) statt des Ordners eine einzige Datei
`<Zeitstempel>.steuer-backup.tar.age`: das Archiv der Sicherung, verschlüsselt mit
[age](https://age-encryption.org) für den öffentlichen Schlüssel (Empfänger `age1pq1…`,
post-quantum-hybrid). Ohne Archivschlüssel bleibt alles beim Ordner.

### Einrichten

```
steuer init_archive_key [--dir <ordner>] [--keyring] [--stdin passphrase]
```

- erzeugt den Schlüssel und trägt nur den **Empfänger** in die Benutzereinstellungen ein
  (`settings.json`, Abschnitt `backup.recipient`; kein Geheimnis). Eine Instanz ohne UI braucht nur
  diesen Wert, um Sicherungen zu schreiben, die sie selbst nicht lesen kann.
- erzeugt eine **Passphrase** aus sechs zufälligen Wörtern (EFF-Wortliste) und nennt sie einmal in der
  Antwort (`generatedPassphrase`). Mit `--stdin passphrase` gibst du eine eigene ein. Abgelehnt werden: weniger als 12 Zeichen, weniger als 6 verschiedene
  Zeichen, nur Ziffern, Buchstaben- oder Tastaturreihen, gängige Passwörter.
- nennt in der Antwort, was auf das **Wiederherstellungsblatt** gehört: den Schlüssel (`identity`) und die
  Kennung (`fingerprint`). Ausdrucken und sicher aufbewahren, nie digital ablegen.
- legt neben die Sicherungen `steuer-archive-key.age`, die mit der Passphrase geschützte
  Schlüsseldatei. `--keyring` legt zusätzlich eine Kopie im Schlüsselbund ab.

Beide Befehle laufen nur in einem Terminal und fragen vorher nach: Sie bestimmen, wer neue Sicherungen
lesen kann.

`steuer rotate_archive_key` erzeugt einen neuen Schlüssel für neue Sicherungen; die Schlüsseldatei
behält die alten, ältere Sicherungen bleiben lesbar. Die Kennung (Kurz-Hash des Empfängers) steht auf dem Blatt. Die Oberfläche zum Einrichten und die
Anzeige der Kennung in den Einstellungen folgen später.

### Was die Verschlüsselung schützt — und was nicht

- Schützt: ein verlorenes oder gestohlenes Gerät mit Sicherungsordner, eine kopierte oder
  hochgeladene Sicherung.
- Schützt nicht: einen laufenden, entsperrten Rechner (die Live-Daten, auch `ledger.db`, liegen
  weiterhin unverschlüsselt; Verschlüsselung im Betrieb ist aufgeschoben) und den Moment des
  Sicherns: der Ordner entsteht kurz als `.partial` im 0700-Sicherungsordner und wird nach der
  Verschlüsselung entfernt.
- **Gehen Blatt und Passphrase beide verloren, sind die Sicherungen verloren.** Es gibt kein
  Zurücksetzen.

### Wiederherstellen

```
steuer restore_backup --file <datei.steuer-backup.tar.age> --identityFile <schlüsseldatei> --stdin passphrase [--dataDir <leer>]
```

Mit `--stdin passphrase` wird die Passphrase am Terminal verdeckt abgefragt (nie als Argument). Statt der
Schlüsseldatei geht `--keyring`. Das Ziel muss **leer** sein; sonst bricht der
Befehl ab, die aktuellen Daten werden nicht angefasst oder verschoben.

**Ohne die App**, mit dem Standardwerkzeug `age` und `tar` (Schlüssel aus dem Blatt in eine Datei):

```
age -d -i schluessel.txt 2026-12-10T10-00-00-000Z.steuer-backup.tar.age | tar x
```

Ist die Schlüsseldatei mit Passphrase geschützt: erst `age -d steuer-archive-key.age > schluessel.txt`.

## Wiederherstellen — von Hand, mit Absicht

Die App stellt nicht selbst wieder her: Eine Sicherung über die aktuellen Daten zu kopieren ist die
eine Aktion, bei der ein falscher Klick den neueren Stand kostet. So geht es:

1. **Alles beenden,** was auf die Daten zugreift: App, `steuer`-Kommandos, MCP-Server.
2. **Den aktuellen Stand beiseitelegen**, nicht löschen — z. B. `transactions-data/` in
   `transactions-data.vorher/` umbenennen, ebenso Manifest und `invoices/`.
3. **Zurückkopieren** aus dem Sicherungsordner (`sources` in `backup.json` nennt die ursprünglichen
   Pfade):
   - `config/<manifest>` → neben die anderen Dateien, wo das Manifest vorher lag;
   - `invoices/` → neben das Manifest;
   - `transactions-data/` → an den bisherigen Ort des Speichers;
   - ggf. `ledger.db` → nach `LEDGER_DB_PATH`.
   Keine `ledger.db-wal`/`-shm` vom alten Stand daneben liegen lassen.
4. **`.env` prüfen** — sie war nicht in der Sicherung und gilt unverändert weiter.
5. **Starten und prüfen,** z. B. `steuer list_backups` und eine Buchungsansicht. Erst danach den
   beiseitegelegten Stand löschen.
