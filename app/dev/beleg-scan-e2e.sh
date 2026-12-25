#!/usr/bin/env bash
# End-to-end check of the receipt scanner: opens it with photos, saves, and looks into the ledger of a
# copy of the demo workspace for the PDF and its text. Drives the app like entity-assistant-e2e.sh.
#
#   app/dev/beleg-scan-e2e.sh <photo>[,<photo>] <word on the receipt> [shots-dir]
#
# Build first (gjsify run build). SIZE="360 740" gives a phone-sized window.
#
# PRIVACY: a COPY of app/demo in a throwaway dir, an empty environment, HOME/XDG and cwd inside it.
set -euo pipefail

PHOTOS="$1"
WORD="$2"
SHOTS="${3:-}"
HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$(cd "$HERE/.." && pwd)"
GJSIFY="$APP/../node_modules/.bin/gjsify"

T="$(mktemp -d)"
APP_PID=""
trap '[ -n "$APP_PID" ] && kill -- -"$APP_PID" 2>/dev/null; rm -rf "$T"' EXIT
fail() { echo "FAIL: $*" >&2; tail -8 "$T/log" >&2; exit 1; }

cp -r "$APP/demo" "$T/demo"
rm -rf "$T"/demo/ledger.db* "$T/demo/transactions-data/documents"
mkdir -p "$T/run" "$T/home"
: > "$T/empty.env"
ID="eu.jumplink.Steuererklaerung.E2e$$x$RANDOM"
OBJ="/$(printf '%s' "$ID" | tr . /)/devtools"
( cd "$T/run" && exec setsid env -i LANG=de_DE.UTF-8 PATH="$PATH" HOME="$T/home" XDG_CONFIG_HOME="$T/cfg" \
    XDG_DATA_HOME="$T/data" XDG_STATE_HOME="$T/state" XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-}" \
    DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-}" WAYLAND_DISPLAY="${WAYLAND_DISPLAY:-}" \
    DISPLAY="${DISPLAY:-}" DOTENV_CONFIG_PATH="$T/empty.env" GJSIFY_DEVTOOLS=1 STEUER_APP_ID="$ID" \
    STEUER_DEMO=1 STEUER_DEMO_DIR="$T/demo" STEUER_APP_VIEW=review STEUER_APP_TAB=alle STEUER_APP_SCAN="$PHOTOS" \
    STEUER_APP_SIZE="${SIZE:-1100 860}" "$GJSIFY" run "$APP/dist/app/steuer-app.gjs.mjs" >"$T/log" 2>&1 ) &
APP_PID=$!

ui() { gjs -m "$HERE/dbus-ui.js" "$ID" "$OBJ" "$@" 2>/dev/null; }
await() {
  for _ in $(seq 1 60); do ui has "$1" && return 0; sleep 0.5; done
  ui texts | tail -12 >&2
  fail "never saw \"$1\""
}
shot() {
  [ -z "$SHOTS" ] && return 0
  mkdir -p "$SHOTS"
  sleep 1.5
  gjs -m "$HERE/dbus-shot.js" "$ID" "$OBJ" "$SHOTS/scan-$1.png" >/dev/null || fail "screenshot $1"
}

await "Seite entfernen"
echo "ok: the photos are open"
shot page
ui click "Ecken" GtkToggleButton >/dev/null
await "Ganzes Foto"
shot corners
ui click "Ecken" GtkToggleButton >/dev/null
ui click "Speichern" GtkButton >/dev/null
await "1 Beleg hinzugefügt"
shot saved

python3 - "$T/demo" "$WORD" <<'PY' || fail "the ledger has no scan with \"$WORD\""
import pathlib, sqlite3, sys
root = pathlib.Path(sys.argv[1])
db = sqlite3.connect(next(root.rglob("ledger.db")))
name, path, text, source = db.execute(
    "SELECT d.filename, d.file_path, o.text, o.source FROM documents d JOIN document_ocr o ON o.doc_id = d.id "
    "WHERE d.filename LIKE 'Scan %'"
).fetchone()
assert source == "scan" and sys.argv[2] in text, (source, text)
assert pathlib.Path(path).read_bytes().startswith(b"%PDF")
print(f"ok: {name} is stored with its text")
PY
