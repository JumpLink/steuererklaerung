#!/usr/bin/env bash
# Whether the installed Flatpak uses an ERiC that a person brought (#172), on every way there is:
# unpacked by `setup_eric` in the data folder of the app, named by ERIC_HOME, and a folder chosen in the
# app, which the sandbox sees through the document portal. ERiC may not be in CI (licence § 4), so a
# stand-in of our own takes its place (eric-standin/standin.c): it shows that the libraries, the plugins
# and the log file work from there, not what ERiC says about a return.
#
#   dbus-run-session -- app/dev/eric-flatpak-check.sh [app id]
#
# Needs gcc, zip, flatpak and xdg-document-portal, and the app installed. It writes into $HOME and sets an
# override for the app, so it wants a machine to throw away: it stops where CI is not set.
set -euo pipefail

[ -n "${CI:-}" ] || { echo "for CI only: it changes the installed app and its data" >&2; exit 2; }

ID="${1:-eu.jumplink.Steuererklaerung}"
HERE="$(cd "$(dirname "$0")" && pwd)"
DATA="$HOME/.var/app/$ID/data"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
FAILS=0

# ---- the stand-in, once as a folder and once as the JAR a person downloads ----
RELEASE="ERiC-44.3.6.0"
RUNTIME="$T/jar/$RELEASE/Linux-x86_64"
mkdir -p "$RUNTIME/lib/plugins"
gcc -shared -fPIC -Wall -Werror -o "$RUNTIME/lib/libericapi.so" "$HERE/eric-standin/standin.c"
echo 'int standin_part(void) { return 0; }' > "$T/part.c"
gcc -shared -fPIC -o "$T/part.so" "$T/part.c"
for lib in ericxerces eSigner otto plugins/commonData plugins/checkUStVA_2026; do
  cp "$T/part.so" "$RUNTIME/lib/$(dirname "$lib")/lib$(basename "$lib").so"
done
(cd "$T/jar" && zip -qr "../$RELEASE-Linux-x86_64.jar" "$RELEASE")

# ---- the app, in its sandbox, with a copy of the demo ----
app() { flatpak run --env=STEUER_DEMO=1 --env=STEUER_DEMO_DIR="$DATA/demo" "--command=${CMD:-steuererklaerung}" "$ID" "$@" </dev/null; }

ok() { printf 'ok    %s\n' "$1"; }
failed() { printf 'FAIL  %s\n%s\n' "$1" "$(tail -15 "$T/out")"; FAILS=$((FAILS + 1)); }

# says <what> <expected text>… -- <command>…: the answer of the command holds every text.
says() {
  local what="$1" expected=() text
  shift
  while [ "$1" != -- ]; do expected+=("$1"); shift; done
  shift
  app "$@" > "$T/out" 2>&1 || true
  for text in "${expected[@]}"; do
    grep -qF -- "$text" "$T/out" || { failed "$what (no $text)"; return 0; }
  done
  ok "$what"
}

checks_return() {
  says "$1: a return is checked" '"available": true' '"valid": true' -- \
    validate_ustva_eric --entityId gbr --year 2026 --quarter 3
}

mkdir -p "$DATA"
CMD=cp app -r /app/demo "$DATA/demo"
CMD=rm app -f "$DATA/demo/ledger.db"
app seed_demo > "$T/out" 2>&1 || failed "the demo data"

says "without ERiC: it says so" '"available": false' '"source": "data"' -- read_eric_status --entityId gbr
says "without ERiC: the XML is written" '<Elster' -- generate_ustva_xml --entityId gbr --year 2026 --quarter 3

mkdir -p "$DATA/steuererklaerung/downloads"
cp "$T/$RELEASE-Linux-x86_64.jar" "$DATA/steuererklaerung/downloads/"
app setup_eric --yes > "$T/out" 2>&1 && ok "data folder: the JAR is unpacked" || failed "data folder: the JAR is unpacked"
says "data folder: it is found" '"available": true' '"source": "data"' -- read_eric_status --entityId gbr
checks_return "data folder"

mkdir -p "$HOME/own-eric"
cp -r "$RUNTIME" "$HOME/own-eric/runtime"
flatpak override --user --env=ERIC_HOME="$HOME/own-eric/runtime" --filesystem="$HOME/own-eric" "$ID"
says "ERIC_HOME: it is found" '"available": true' '"source": "env"' -- read_eric_status --entityId gbr
checks_return "ERIC_HOME"
flatpak override --user --reset "$ID"

# What the file chooser of the app gets for a folder outside the sandbox: a path of the document portal.
mkdir -p "$HOME/chosen"
rm -rf "$DATA/steuererklaerung/logs"
cp -r "$RUNTIME" "$HOME/chosen/eric"
portal="$(flatpak document-export --app="$ID" --allow-read --allow-write "$HOME/chosen/eric" | tail -1)"
echo "the portal gives $portal"
app save_eric_home --entityId gbr --ericHome "$portal" --yes > "$T/out" 2>&1 || failed "chosen folder: it is saved"
says "chosen folder: it is found" '"available": true' '"source": "config"' "$portal" -- read_eric_status --entityId gbr
checks_return "chosen folder"
[ -s "$DATA/steuererklaerung/logs/eric.log" ] && ok "chosen folder: the log is in the data folder" \
  || { find "$DATA/steuererklaerung" "$HOME/chosen" > "$T/out"; failed "chosen folder: the log"; }

echo "eric-flatpak-check: $FAILS failed"
[ "$FAILS" -eq 0 ]
