#!/bin/sh
# Prove that a packaged app runs, before release.yml offers it to anybody.
#
#   prove-package.sh command <version> <program> [args…]   needs no display
#   prove-package.sh window <program> [args…]              needs xvfb-run, dbus-run-session and gdbus
#
# <program> is what a person starts: the installed command, the AppImage, the program inside the .app, or
# `flatpak run <id>`. `command` asks it for its version, lets it create and read its database, and lists the
# tools of its MCP server. `window` starts it on an invisible screen and waits until it answers.
# Every run gets an empty home, as on the first start on a new computer. Plain sh: it also runs on macOS and in
# the Git Bash of a Windows runner.
set -eu

mode="$1"; shift
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT

fail() {
    echo "::error::$1"
    for f in out err; do
        [ ! -s "$T/$f" ] || { echo "--- $f"; tail -c 4000 "$T/$f"; }
    done
    exit 1
}

fresh_home() {
    rm -rf "$T/home"
    mkdir -p "$T/home/data" "$T/home/config" "$T/home/cache" "$T/home/state"
    export HOME="$T/home" XDG_DATA_HOME="$T/home/data" XDG_CONFIG_HOME="$T/home/config" \
        XDG_CACHE_HOME="$T/home/cache" XDG_STATE_HOME="$T/home/state"
}

# macOS has no `timeout`; there the time limit of the workflow step ends a program that hangs.
limited() {
    if command -v timeout >/dev/null 2>&1; then timeout 90 "$@"; else "$@"; fi
}

case "$mode" in
command)
    version="$1"; shift

    fresh_home
    limited "$@" --version >"$T/out" 2>"$T/err" || fail "--version failed or did not end"
    got="$(tr -d '\r' <"$T/out")"
    [ "$got" = "$version" ] || fail "the package says it is version '$got', expected $version"
    echo "version: $got"

    limited "$@" ledger_status >"$T/out" 2>"$T/err" || fail "ledger_status failed or did not end"
    grep -q '"schemaVersion"' "$T/out" || fail "ledger_status did not read the database"
    echo "database: created and read"

    # stdin stays open until the answer is there: the server ends when it closes.
    fresh_home
    : >"$T/out"
    {
        printf '%s\n' \
            '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"ci","version":"0"}}}' \
            '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
            '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
        i=0
        while [ "$i" -lt 60 ] && ! grep -q '"id":2' "$T/out"; do sleep 1; i=$((i + 1)); done
    } | STEUER_DEMO=1 limited "$@" mcp >"$T/out" 2>"$T/err" || true
    grep -q '"serverInfo"' "$T/out" || fail "the MCP server did not answer"
    tools="$(grep '"id":2' "$T/out" | grep -o '"name":"[a-z_0-9]*"' | wc -l | tr -d ' ')"
    [ "$tools" -gt 0 ] || fail "the MCP server lists no tools"
    echo "MCP server: $tools tools"
    ;;

window)
    fresh_home
    # The session bus is needed because the app answers over D-Bus.
    xvfb-run -a dbus-run-session -- sh "$0" window-inside "$@"
    ;;

window-inside)
    # An id of its own, so that the answer can only come from this start.
    export GJSIFY_DEVTOOLS=1 STEUER_DEMO=1 STEUER_APP_ID=eu.jumplink.Steuererklaerung.CI
    "$@" >"$T/out" 2>"$T/err" &
    app=$!
    i=0
    while [ "$i" -lt 60 ]; do
        if gdbus call --session --dest eu.jumplink.Steuererklaerung.CI \
            --object-path /eu/jumplink/Steuererklaerung/CI/devtools \
            --method org.gjsify.Devtools.GetStatus >"$T/status" 2>/dev/null; then
            echo "window: the app answered"
            cat "$T/status"
            kill "$app" 2>/dev/null || true
            exit 0
        fi
        kill -0 "$app" 2>/dev/null || fail "the app ended before it answered"
        sleep 1
        i=$((i + 1))
    done
    kill "$app" 2>/dev/null || true
    fail "the app never answered, it did not start"
    ;;

*)
    echo "unknown mode: $mode" >&2
    exit 2
    ;;
esac
