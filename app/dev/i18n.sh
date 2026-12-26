#!/usr/bin/env bash
# Extract translatable strings and compile the catalogues.
#
#   dev/i18n.sh extract    refresh po/<domain>.pot and merge it into every po/*.po
#   dev/i18n.sh compile    build dist/locale/<lang>/LC_MESSAGES/<domain>.mo, and lotsman.mo beside it
#
# ONE xgettext invocation covers TypeScript and Blueprint, which is not obvious: xgettext has no
# Blueprint parser at all (0.26 rejects `--language=Blueprint` outright), but Blueprint's `_("…")`
# and `C_("ctx", "…")` are lexically function calls -- exactly what the JavaScript scanner collects.
# Measured on a .blp holding both forms plus one unmarked literal: the marked strings come out and
# the unmarked one stays out.
set -euo pipefail

cd "$(dirname "$0")/.."
DOMAIN='eu.jumplink.Steuererklaerung'
POT="po/$DOMAIN.pot"
LOTSMAN_PO='../node_modules/@lotsman/widget/po'

case "${1:-}" in
extract)
    # `--from-code` matters: without it xgettext refuses any non-ASCII msgid, and German source
    # strings that have not been converted yet are full of them.
    # The Android shell (`../app-android/app`) shares the catalogue: one domain, one German file. Its
    # unit tests are `*.test.ts`; they hold English fixtures, not UI strings.
    {
        find src -type f \( -name '*.ts' -o -name '*.blp' \) -not -name '*.spec.ts'
        find ../app-android/app -type f \( -name '*.ts' -o -name '*.blp' \) -not -name '*.test.ts'
    } | sort > po/POTFILES.in
    xgettext \
        --files-from=po/POTFILES.in \
        --output="$POT" \
        --from-code=UTF-8 \
        --language=JavaScript \
        --keyword=_ \
        --keyword=_n:1,2 \
        --keyword=_p:1c,2 \
        --keyword=C_:1c,2 \
        --add-comments=TRANSLATORS \
        --package-name="$DOMAIN" \
        --msgid-bugs-address='https://github.com/JumpLink/steuererklaerung/issues'
    # The store text lives in the committed metainfo (`dev/metainfo.sh`). xgettext has an AppStream
    # reader, but the ITS rules shipped with the macOS gettext toolchain omit release descriptions
    # and keywords, so we use our own rules to keep Linux and macOS extraction identical.
    xgettext \
        --join-existing \
        --output="$POT" \
        --from-code=UTF-8 \
        --its=dev/metainfo.its \
        --package-name="$DOMAIN" \
        --msgid-bugs-address='https://github.com/JumpLink/steuererklaerung/issues' \
        "data/$DOMAIN.metainfo.xml"
    while read -r lang; do
        [ -n "$lang" ] || continue
        # `--previous` keeps the old msgid next to a fuzzy match, which is the only thing that makes
        # a reworded string reviewable instead of guesswork.
        msgmerge --update --previous --backup=none "po/$lang.po" "$POT"
    done < po/LINGUAS
    printf 'extracted %s msgids\n' "$(grep -c '^msgid "' "$POT")"
    ;;
compile)
    while read -r lang; do
        [ -n "$lang" ] || continue
        out="dist/locale/$lang/LC_MESSAGES"
        mkdir -p "$out"
        # `--check` refuses a catalogue whose format specifiers do not match its msgid: a `%s`
        # dropped in translation is a crash at the call site, not a cosmetic defect.
        msgfmt --check --output-file="$out/$DOMAIN.mo" "po/$lang.po"
        printf 'compiled %-6s -> %s\n' "$lang" "$out/$DOMAIN.mo"
        # The assistant's chat is lotsman's widget with a catalogue of its own, looked up in the same directory.
        # Without it a German window has an English chat in it, and nothing says so.
        if [ -f "$LOTSMAN_PO/$lang.po" ]; then
            msgfmt --check --output-file="$out/lotsman.mo" "$LOTSMAN_PO/$lang.po"
            printf 'compiled %-6s -> %s\n' "$lang" "$out/lotsman.mo"
        else
            printf 'no %s catalogue in %s\n' "$lang" "$LOTSMAN_PO" >&2
            exit 1
        fi
    done < po/LINGUAS
    ;;
*)
    printf 'usage: %s <extract|compile>\n' "$0" >&2
    exit 2
    ;;
esac
