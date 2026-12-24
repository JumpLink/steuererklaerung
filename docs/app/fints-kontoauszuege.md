# PDF-Kontoauszüge per FinTS ins DMS

`steuer apply_fints_statements` holt die elektronischen Kontoauszüge (PDF) der Bank per FinTS
(HKEKA/HIEKA) und legt sie über den DMS-Provider der Entität ab — nie direkt in Paperless.

> **Jeder Abruf löst eine TAN-Freigabe aus** (SecureGo o. ä.). Nur starten, wo sie bestätigt
> werden kann.

## Aufruf

```bash
steuer plan_fints_statements --entityId <id>          # zeigt, was fehlt
steuer apply_fints_statements --entityId <id>         # lädt fehlende Auszüge hoch
steuer plan_fints_statements --entityId <id> --gaps   # fehlende Nummern, ohne Bankkontakt
```

| Option | Wirkung |
|--------|---------|
| `--entityId` | Entität, deren DMS verwendet wird (Standard: die Standard-Entität). |
| `--account`, `--accountNumber` | Nur diese FinTS-Konfiguration bzw. dieses Konto. |
| `--from YYYY-MM-DD` | Auszüge überspringen, die vor diesem Tag enden. |
| `--gaps` | Nur beim Plan: Lücken in der Auszugsnummerierung je Konto und Jahr (nur DMS). |

## Ablage

- Dokumenttyp **Kontoauszug** (muss im DMS existieren, sonst Fehler), Tag **Neu**.
- Korrespondent = Name der Bank, **nur wenn er bereits existiert**; sonst Hinweis, nichts wird angelegt.
- Titel: `Kontoauszug <Konfigname> <Kontonummer> <Jahr>/<Nr>`.

## Doppelte vermeiden

Das DMS hat keine freien Zusatzfelder, daher ist der Titel die Identität: ein Auszug, dessen
Titel schon unter dem Typ „Kontoauszug" existiert, wird nicht erneut hochgeladen. Identische
Bytes fängt zusätzlich die Prüfsumme des DMS ab; das zählt als „schon vorhanden", nicht als Fehler.

## Fehler

Bietet die Bank kein HIEKAS oder kein PDF-Format an, bricht der Abruf pro Konto mit einer
klaren Meldung ab; andere Konten laufen weiter.

## MCP

`plan_fints_statements` (Plan, schreibt nichts, löst aber eine TAN aus; Parameter `gaps`)
und `apply_fints_statements` (schreibt; hinter dem Read-only-Gate gesperrt).
