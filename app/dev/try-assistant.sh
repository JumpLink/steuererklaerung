#!/usr/bin/env bash
# Start the app with the demo data and an empty data folder, but with the agents and logins this computer has.
#
#   bash app/dev/try-assistant.sh
#
# For trying the assistant with a real agent. The app reads nothing of its real data: settings, books, keyring
# and `.env` are empty stand-ins in a temporary folder, which goes when the window is closed. The home folder
# stays the real one, because agents such as Claude Code and Pi keep their login there. OpenCode keeps its login
# in the data folder, so here it has none.
#
# What is asked in the chat goes to the provider of the agent, with the demo data, and counts there as usual.
set -euo pipefail

cd "$(dirname "$0")/.."
APP="$PWD"
export PATH="$APP/../node_modules/.bin:$PATH"
T="$(mktemp -d "${TMPDIR:-/tmp}/steuer-try-XXXXXX")"
trap 'rm -rf "$T"' EXIT

# Real credentials and paths a shell may carry.
for name in $(compgen -e | grep -E '^(QONTO|PAPERLESS|FINTS|INWX|ELSTER|STEUER|BUCHHALTUNG|SCALEWAY|BILLING|LLM|BH)_|^(LEDGER_DB_PATH|TRANSACTIONS_DATA_DIR|LOG_FILE)$' || true); do
    unset "$name"
done

[ -f dist/app/steuer-app.gjs.mjs ] && [ "${1:-}" != --build ] || gjsify run build:app
[ -d dist/locale ] || bash dev/i18n.sh compile

DATA="$T/data/steuererklaerung"
mkdir -p "$T"/{config/eu.jumplink.Steuererklaerung,data,state,cache,work}
# Only what is in the repository: a demo that was used already holds a store of its own.
mkdir "$T/demo"
git ls-files -z demo | xargs -0 cp --parents -t "$T"
: > "$T/empty.env"
echo '{"version":1,"welcomeCompleted":true}' > "$T/config/eu.jumplink.Steuererklaerung/settings.json"

echo "Data folder of this try: $T"
XDG_CONFIG_HOME="$T/config" XDG_DATA_HOME="$T/data" XDG_STATE_HOME="$T/state" XDG_CACHE_HOME="$T/cache" \
    DOTENV_CONFIG_PATH="$T/empty.env" GSETTINGS_BACKEND=memory \
    SECRET_BACKEND=file SECRET_FILE_TEST_PATH="$T/keyring" SECRET_FILE_TEST_PASSWORD=try \
    STEUER_DEMO=1 STEUER_DEMO_DIR="$T/demo" STEUER_APP_ID="eu.jumplink.Steuererklaerung.Try$$" \
    bash dev/start-app.sh > "$T/app.log" 2>&1 || { tail -20 "$T/app.log"; }

echo
echo 'Changes the assistant made (tool and outcome):'
if [ -s "$DATA/assistant-changes.ndjson" ]; then
    jq -r '"  \(.tool)  \(.outcome)"' "$DATA/assistant-changes.ndjson"
else
    echo '  none'
fi
echo 'Functions an agent could not take during the chat (agent and tool):'
if [ -s "$DATA/assistant-tools.json" ]; then
    jq -r 'to_entries[] | "  \(.key): \(.value | join(", "))"' "$DATA/assistant-tools.json"
else
    echo '  none'
fi
