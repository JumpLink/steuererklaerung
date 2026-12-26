#!/usr/bin/env bash
# End-to-end check of how the settings store a change, against the demo workspace — drives the real
# desktop app over the devtools D-Bus plane, like country-e2e.sh.
#
#   app/dev/settings-e2e.sh [shots-dir]     (build first: gjsify run build:gjs, then gjsify run build:app)
#
# The run, on the private entity of the demo:
#   1. three switches of three groups are flipped right after each other: all three are stored, and
#      nothing else in the file has changed;
#   2. another program changes the file, then a switch is flipped: the banner says so, the change of the
#      other program stays, the switch is not stored, and it can be flipped again after that.
#
# PRIVACY: same isolation as country-e2e.sh — a COPY of app/demo in a throwaway dir, an empty
# environment (no credentials, no LLM), HOME/XDG and cwd inside it, and a Paperless stub that answers
# every request with an empty list. The committed demo is never modified.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$(cd "$HERE/.." && pwd)"
SHOTS="${1:-}"
GJSIFY="$APP/../node_modules/.bin/gjsify"
[ -x "$GJSIFY" ] || GJSIFY="$(command -v gjsify)"

T="$(mktemp -d)"
APP_PID=""
stop_app() {
  if [ -n "$APP_PID" ]; then
    kill -- -"$APP_PID" 2>/dev/null || kill "$APP_PID" 2>/dev/null || true
    APP_PID=""
  fi
  return 0
}
STUB_PID=""
trap 'stop_app; [ -n "$STUB_PID" ] && kill "$STUB_PID" 2>/dev/null; rm -rf "$T"' EXIT

cat > "$T/stub.py" <<'PY'
import http.server, json
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = json.dumps({"count": 0, "next": None, "previous": None, "results": []}).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    do_POST = do_GET
    def log_message(self, *a): pass
srv = http.server.HTTPServer(("127.0.0.1", 0), H)
print(srv.server_address[1], flush=True)
srv.serve_forever()
PY
python3 "$T/stub.py" > "$T/stub.port" &
STUB_PID=$!
for _ in $(seq 1 20); do [ -s "$T/stub.port" ] && break; sleep 0.2; done
STUB_PORT="$(cat "$T/stub.port")"

fail() { echo "FAIL: $*" >&2; [ -f "$T/log" ] && grep -v "^\$" "$T/log" | tail -5 >&2; exit 1; }
step() { echo "ok: $*"; }

launch() {
  stop_app
  if [ -z "${KEEP:-}" ]; then
    rm -rf "$T/demo" "$T/home"
    cp -r "$APP/demo" "$T/demo"
    rm -f "$T"/demo/ledger.db-*
    node -e 'const f=process.argv[1],fs=require("fs");fs.writeFileSync(f,JSON.stringify(JSON.parse(fs.readFileSync(f,"utf8")),null,2)+"\n")' \
      "$T/demo/steuererklaerung.json"
    cp "$T/demo/steuererklaerung.json" "$T/start.json"
  fi
  mkdir -p "$T/home" "$T/cfg" "$T/data"
  : > "$T/empty.env"
  echo '{"name":"settings-e2e","private":true}' > "$T/package.json"
  ID="eu.jumplink.Steuererklaerung.E2e$$x$RANDOM"
  OBJ="/$(printf '%s' "$ID" | tr . /)/devtools"
  ( cd "$T" && exec setsid env -i LANG="${E2E_LANG:-de_DE.UTF-8}" PATH="$PATH" HOME="$T/home" XDG_CONFIG_HOME="$T/cfg" XDG_DATA_HOME="$T/data" \
      XDG_STATE_HOME="$T/home/.local/state" XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-}" DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-}" \
      WAYLAND_DISPLAY="${WAYLAND_DISPLAY:-wayland-0}" DISPLAY="${DISPLAY:-:0}" \
      DOTENV_CONFIG_PATH="$T/empty.env" PAPERLESS_BASE_URL=http://127.0.0.1:$STUB_PORT PAPERLESS_API_TOKEN=demo GJSIFY_DEVTOOLS=1 STEUER_APP_ID="$ID" STEUER_DEMO=1 \
      STEUER_WORKSPACE="$T/demo/steuererklaerung.json" TRANSACTIONS_DATA_DIR="$T/demo/transactions-data" \
      LEDGER_DB_PATH="$T/demo/ledger.db" STEUER_APP_SIZE="1280 900" STEUER_APP_ENTITY=privat STEUER_APP_YEAR=2026 "$@" \
      "$GJSIFY" run "$APP/dist/app/steuer-app.gjs.mjs" >"$T/log" 2>&1 ) &
  APP_PID=$!
  for _ in $(seq 1 80); do
    gdbus call --session --dest "$ID" --object-path "$OBJ" --method org.gjsify.Devtools.GetStatus >/dev/null 2>&1 && break
    sleep 0.5
  done
}

ui() { gjs -m "$HERE/dbus-ui.js" "$ID" "$OBJ" "$@"; }
await() {
  for _ in $(seq 1 40); do ui has "$1" && return 0; sleep 0.5; done
  ui texts 2>/dev/null | grep -F "${1:0:10}" | head -5 | cut -c1-200 >&2 || true
  fail "never saw \"$1\""
}
absent() {
  for _ in $(seq 1 40); do ui has "$1" || return 0; sleep 0.5; done
  fail "\"$1\" is still there"
}
click() {
  ui click "$@" >/dev/null || fail "cannot click \"$1\""
  sleep 1.5
}
shot() {
  [ -z "$SHOTS" ] && return 0
  mkdir -p "$SHOTS"
  sleep 1.5
  gjs -m "$HERE/dbus-shot.js" "$ID" "$OBJ" "$SHOTS/settings-$1.png" >/dev/null || fail "screenshot $1"
}

est() {
  python3 -c '
import json, sys
est = next(e for e in json.load(open(sys.argv[1]))["entities"] if e["id"] == "privat")["est"]
year = next((j for j in est["jahre"] if j["jahr"] == 2026), {})
print(est.get("abgabe_extern", "-"), year.get("vorsorge", {}).get("ag_zuschuss", "-"),
      year.get("werbungskosten", {}).get("homeoffice_anderer_arbeitsplatz", "-"), est["person"].get("telefon", "-"))
' "$T/demo/steuererklaerung.json"
}
stored() {
  for _ in $(seq 1 40); do [ "$(est)" = "$1" ] && return 0; sleep 0.25; done
  fail "stored is \"$(est)\", want \"$1\""
}

FILES_OWN="Gibt selbst ab" SUBSIDY="Arbeitgeberzuschuss" WORKPLACE="Anderer Arbeitsplatz stand zur Verfügung"
CHANGED="wurde zwischenzeitlich von außen geändert"

# ── 1. Three changes at once ─────────────────────────────────────────────────────────────────────
launch STEUER_APP_VIEW=settings
await "$SUBSIDY"
step "the settings of the private entity are there: $(est)"
ui click "$FILES_OWN" AdwSwitchRow >/dev/null
ui click "$SUBSIDY" AdwSwitchRow >/dev/null
ui click "$WORKPLACE" AdwSwitchRow >/dev/null
stored "True False False -"
absent "$CHANGED"
python3 -c '
import json, sys
now, start = json.load(open(sys.argv[1])), json.load(open(sys.argv[2]))
for m in (now, start):
    est = next(e for e in m["entities"] if e["id"] == "privat")["est"]
    est.pop("abgabe_extern", None)
    for j in est["jahre"]:
        j.get("vorsorge", {}).pop("ag_zuschuss", None)
        j.get("werbungskosten", {}).pop("homeoffice_anderer_arbeitsplatz", None)
    est["jahre"] = [j for j in est["jahre"] if j["jahr"] != 2026]
sys.exit(0 if now == start else 1)
' "$T/demo/steuererklaerung.json" "$T/start.json" || fail "something else in the file has changed"
step "three changes right after each other: all three stored, nothing else changed"

# ── 2. Another program changes the file ──────────────────────────────────────────────────────────
python3 -c '
import json, sys
m = json.load(open(sys.argv[1]))
next(e for e in m["entities"] if e["id"] == "privat")["est"]["person"]["telefon"] = "0123"
open(sys.argv[1], "w").write(json.dumps(m, indent=2, ensure_ascii=False) + "\n")
' "$T/demo/steuererklaerung.json"
ui click "$SUBSIDY" AdwSwitchRow >/dev/null
await "$CHANGED"
stored "True False False 0123"
shot changed-outside
click "$SUBSIDY" AdwSwitchRow
stored "True True False 0123"
# The words stay in the widget of the banner while it is folded in, so only the picture shows it gone.
shot repeated
step "a change from outside is noticed and kept, and the input can be repeated"

grep -aiE "CRITICAL|TypeError|ReferenceError" "$T/log" | head -5 >&2 && fail "errors in the app log" || true
echo "settings-e2e: all steps passed"
