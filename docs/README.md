# Dokumentation

Das Handbuch zur App: der steuerliche Ablauf, den sie unterstützt, die Prozesse rundherum und
die belegten Referenzen, gegen die ihre Zahlen geprüft werden.

**Kommandoreferenz** (alle CLI-Befehle, Konfiguration, Architektur): [`../app/README.md`](../app/README.md).
**Für Agenten**: [`../AGENTS.md`](../AGENTS.md).

> **Was hier NICHT steht.** Diese Doku ist bewusst frei von konkreten Zahlen, Steuernummern,
> Kontoverbindungen und Kundennamen. Alles Betriebsspezifische lebt in der gitignorierten
> `steuererklaerung.json` (Stammdaten, Steuernummern, Konten, wiederkehrende Rechnungen), im lokalen
> Ledger-Store und im DMS (Paperless-ngx bzw. das eingebaute DMS) — nie im Repo. Wenn du beim
> Schreiben eines Dokuments eine echte Zahl brauchst, gehört das Dokument nicht hierher.

**Was als Nächstes gebaut wird**: [`plan.md`](plan.md).

## Ablauf & Fristen

| Dokument | Beschreibung |
|----------|-------------|
| [steuer-workflow.md](steuer-workflow.md) | Der Quartals- und Jahreszyklus: welche Kommandos in welcher Reihenfolge |
| [fristen.md](fristen.md) | USt-VA-Termine, Dauerfristverlängerung, Jahreserklärungen |

## Prozesse

| Dokument | Beschreibung |
|----------|-------------|
| [prozesse/jahresabschluss.md](prozesse/jahresabschluss.md) | Jahresabschluss & EÜR — Datengrundlage, Ablauf, Formular-Status je Erklärung |
| [prozesse/elster-web-formular.md](prozesse/elster-web-formular.md) | Ein Jahresformular in Mein ELSTER eintragen: Ablauf, Fallen, offene Tooling-Lücken |
| [prozesse/rechnungsstellung.md](prozesse/rechnungsstellung.md) | § 14 UStG — Pflichtangaben und Workflow für Ausgangsrechnungen |

## Für Agenten

Aus [`AGENTS.md`](../AGENTS.md) ausgelagerte Details — dort bleiben nur die harten Regeln.

| Dokument | Beschreibung |
|----------|-------------|
| [agents/elster-config.md](agents/elster-config.md) | `--entity`, Manifest, Rename-Fallback, das Setup hinter den Codepfaden, EÜR-Modell (AfA, Privatanteile, Betriebsaufgabe), Berichte |
| [agents/eric.md](agents/eric.md) | ERiC: Lizenz, wie Release-Builds es mitliefern, Setup, Suchreihenfolge, warum optional |
| [agents/api-clients.md](agents/api-clients.md) | Konvention für handgeschriebene REST-Clients (Qonto) und Ablauf für einen neuen Endpoint |
| [agents/ai-enrichment.md](agents/ai-enrichment.md) | Ein Prompt-Quelle, `ai_note`, `dms_*`- und `contracts_*`-Tools, registrierte MCP-Prompts |
| [agents/check-gates.md](agents/check-gates.md) | `check:fields`, `check:ai` und `check:assistant-tiers`: was sie prüfen und wie man Ausnahmen einträgt |
| [agents/command-layer.md](agents/command-layer.md) | Die Kommando-Schicht: jede Schreiboperation ist ein Kommando — Aktionen, Envelope, Journal, Idempotenz und die offene Lücke (Transaktion) |
| [agents/cli-from-catalog.md](agents/cli-from-catalog.md) | Die CLI aus dem Aktionskatalog (Schritt 1d-cli): ein Befehl je Aktion, Flags aus dem Schema, Herkunft `cli`, Bestätigung statt Freigabe |

## Referenzen

| Dokument | Beschreibung |
|----------|-------------|
| [references/tax-sources.md](references/tax-sources.md) | **Steuerrechtliche Konstanten je Veranlagungszeitraum — jede mit Quelle und Abrufdatum.** Die zentrale Registry, auf die der Code per Kommentar verweist |
| [references/elster-schemas.md](references/elster-schemas.md) | Formular → DatenArt / Nutzdaten-Root / Kennzahlen, verifiziert aus der lokalen ERiC-Distribution |
| [research/austria.md](research/austria.md) | Machbarkeit Österreich (Einzelunternehmer): E/A, UVA, E1/E1a, FinanzOnline-Webservices, Aufwandsschätzung |
| [research/sync-encryption-assistant.md](research/sync-encryption-assistant.md) | Verschlüsselung at-rest, serverloser Geräteabgleich (P2P/Mailbox) und der Assistent mit Claude Code und Pi — Stand, Optionen, Stufenplan, Entscheidungen |
| [research/contracts-prior-art.md](research/contracts-prior-art.md) | Verträge: Firefly III, Wallos, Kündigungsdienste und Rechtslage — was die Vertragsverwaltung übernimmt |

## Architektur

| Dokument | Beschreibung |
|----------|-------------|
| [adr/README.md](adr/README.md) | Architekturentscheidungen (ADR): Format, Nummerierung, Status, Liste |
| [adr/0001-country-modules-and-per-entity-tax-switch.md](adr/0001-country-modules-and-per-entity-tax-switch.md) | Ländermodule und ein Schalter je Entität für die deutschen Steuerfunktionen |
| [adr/0002-all-ai-through-lotsman-and-opencode.md](adr/0002-all-ai-through-lotsman-and-opencode.md) | Alle KI-Funktionen über lotsman und den mitgelieferten opencode, eine Anmeldung |
| [adr/0003-backend-agnostic-dms-inbox-tools.md](adr/0003-backend-agnostic-dms-inbox-tools.md) | Backend-unabhängige `dms_*`-Tools für den Eingangs-Workflow |
| [adr/0004-contracts.md](adr/0004-contracts.md) | Verträge: eigene Tabellen im Ledger, Abgleich mit Buchungen, Kündigungsfristen |
| [adr/0005-assistant-writes-in-two-tiers.md](adr/0005-assistant-writes-in-two-tiers.md) | Der Assistent darf schreiben: zwei Freigabestufen, Sicherung je Sitzung, Änderungsprotokoll |
| [adr/0006-primary-and-secondary-instances.md](adr/0006-primary-and-secondary-instances.md) | Abgleich zwischen Instanzen: eine Hauptinstanz, beliebig viele Zweitinstanzen (Entwurf) |
| [adr/0007-encryption-at-rest-backups-first.md](adr/0007-encryption-at-rest-backups-first.md) | Verschlüsselung at-rest: zuerst verschlüsselte Sicherungen im age-Format (Entwurf) |
| [architecture/country-inventory.md](architecture/country-inventory.md) | Jede Stelle im Code, die deutsches Steuerrecht annimmt — Grundlage von ADR 0001 |
| [architecture/ai-jobs-study.md](architecture/ai-jobs-study.md) | Studie: KI-Aufrufe ohne Chat (Belegauswertung) unter dem lotsman/opencode-Ansatz |
| [architecture/support-per-channel.md](architecture/support-per-channel.md) | Welche Unterstützungs-Links ein Vertriebskanal zeigen darf (#62) |

## Oberflächen

| Dokument | Beschreibung |
|----------|-------------|
| [paperless-konfiguration.md](paperless-konfiguration.md) | Vorgeschlagenes Schema für Tags, Korrespondenten und Dokumenttypen in Paperless-NGX |
| [app/README.md](app/README.md) | Native GNOME-App — Bildschirm für Bildschirm, wofür jede Ansicht da ist (Screenshots aus der Demo-Entität, in [screenshots/](screenshots/)) |
| [app/plattformen.md](app/plattformen.md) | macOS- und Windows-Pakete: Artefakte, wo Geheimnisse liegen, bekannte Grenzen |
| [app/backup.md](app/backup.md) | Sicherung (App, `steuer backup`, automatisch vor Migrationen): was hineinkommt, wo sie liegt, wie man von Hand wiederherstellt |
| [app/ki-und-mcp.md](app/ki-und-mcp.md) | KI-Assistent (pro Benutzer; einrichten, was er darf, was gesendet wird) und MCP-Server für externe Agenten (Manifest): zwei unabhängige Schalter und warum sie dort liegen |
| [app/mcp-clients.md](app/mcp-clients.md) | Externe Agenten verbinden: Startbefehl je Installation (Flatpak, Paket, Checkout) und das Konfigurationsformat von Claude Desktop/Code, opencode, Cursor, VS Code |
| [app/lotsman-entwicklung.md](app/lotsman-entwicklung.md) | `@lotsman/*` kommt von npm; `gjsify link ../lotsman` als optionaler Dev-Weg (und Entlinken vor `--immutable`), `preserveSymlinks`, geplanter, noch nicht gebauter Flatpak |
| [app/i18n-status.md](app/i18n-status.md) | Übersetzung der Oberfläche (Englisch/Deutsch): übersetzte und offene Ansichten, Terminologie, was Deutsch bleibt |
| [android/shared-core.md](android/shared-core.md) | Der gemeinsame Kern auf Android: was auf dem Emulator läuft, was fehlt und wie es gebaut wird |
| [android/target-gap.md](android/target-gap.md) | Android-Port: gemessene Lücken des NativeScript-Ziels (Blueprints, Widgets, Enums), Stand und Messbefehl |
| [android/spike-report.md](android/spike-report.md) | Android-Spike: echtes Fenster aus den Blueprints auf Emulator, Messwerte, sieben Builder-Lücken und ihre Zuordnung zu P3/P4 |
| [app/mobile-layout.md](app/mobile-layout.md) | Entwurf für die Telefon-Breite (360 × 760): Navigationsmodell, gemeinsame Bausteine, Ansicht für Ansicht, Umsetzungsplan |
| [ideen-nutzerfuehrung.md](ideen-nutzerfuehrung.md) | Ideenliste nach Priorität: einfacher bedienen, früher warnen, ohne KI nutzbar (Konzepte, keine Aufträge) |

## Warum die Quellenpflicht

Diese App ersetzt keinen Steuerberater, sie bereitet die Erklärung selbst auf. Damit ist jede
Zahl, die sie berechnet, nur so viel wert wie ihre Herleitung. Deshalb gilt: **keine
steuerrechtliche Konstante ohne Quelle, Abrufdatum und Veranlagungszeitraum** in
[references/tax-sources.md](references/tax-sources.md) — und viele davon ändern sich jährlich.
Verbindlich ist am Ende der Steuerbescheid; die Übermittlung validiert ERiC.
