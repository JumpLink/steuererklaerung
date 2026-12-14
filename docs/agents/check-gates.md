# Build gates: check:fields, check:ai and check:assistant-tiers

All run inside `gjsify run check`.

- **`check:fields`** listet jedes schreibbare Schema-Feld ohne Oberfläche im Desktop-Frontend.
  Neues Feld im Manifest-Schema → entweder eine Zeile dafür bauen oder es in
  `app/dev/field-coverage.allow.json` mit Begründung eintragen; die Liste soll schrumpfen. Sie ist
  entstanden, weil jede bis dahin gefundene Lücke (Steuernummer, Klassifizierungsregeln,
  Gewerbesteuer, Kinder) dadurch gefunden wurde, dass jemand darüber gestolpert ist.
- **`check:ai`** listet jede Datei, die die KI erreicht (`getLLMProvider`, Agent-SDK), und verlangt je einen
  Weg ohne KI in `app/dev/ai-boundary.allow.json` (`ohneKi`, ggf. `idee`); veraltete Einträge sind rot.
- **`check:assistant-tiers`** liest den Katalog (`app/src/core/commands/catalog/`) als Quelltext. Die
  Stufe eines Schreibwerkzeugs ist ein Feld der Aktion (`approval`, `personOnly`, `selfQueueing`,
  `neverUnattended`), keine Namensliste. Das Gate legt fest, welche Aktionen Freigabe verlangen und
  welche dem Agenten nie angeboten werden; wer eine Aktion in eine dieser Mengen schiebt, ändert
  die Mengen in `app/dev/check-assistant-tiers.js` im selben Commit. Rot außerdem bei `approval` und
  `personOnly` zugleich, bei `neverUnattended` ohne `approval`/`selfQueueing` und bei einer Aktion,
  deren Name oder `effects` das Gate nicht lesen kann (ADR 0005, ADR 0008).
