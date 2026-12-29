#!/bin/sh
# Makes the key that signs the Android app, once, and gives it to the release workflow.
#
#   sh app-android/signing-key.sh <folder outside of the repository>
#
# Android installs an update only when it has the same key. Without the key nobody can update the installed
# apps, so the file and its password belong in a safe place too (docs/android/release.md). GitHub gives
# neither of them back. The password is never printed; it goes into the keyring.
set -eu

REPO=JumpLink/steuererklaerung
ALIAS=steuererklaerung
FOLDER=${1:?"usage: signing-key.sh <folder outside of the repository>"}
FILE="$FOLDER/steuererklaerung-android.jks"

for tool in keytool secret-tool openssl gh; do
    command -v "$tool" > /dev/null || { echo "$tool is missing" >&2; exit 1; }
done
[ ! -e "$FILE" ] || { echo "$FILE is there already" >&2; exit 1; }
mkdir -p "$FOLDER"
! git -C "$FOLDER" rev-parse --git-dir > /dev/null 2>&1 || { echo "$FOLDER is in a git repository" >&2; exit 1; }
secrets=$(gh secret list -R "$REPO" --json name --jq '.[].name')
case "$secrets" in *ANDROID_KEYSTORE*) echo "$REPO has a key already; another one would end all updates" >&2; exit 1 ;; esac

umask 077
PASSWORD=$(openssl rand -hex 32)
export PASSWORD
# The keyring first: a key without its password is worth nothing.
printf '%s' "$PASSWORD" | secret-tool store --label="Steuererklärung: signing key of the Android app" \
    service eu.jumplink.steuererklaerung.android-signing key "$ALIAS"
keytool -genkeypair -keystore "$FILE" -storetype PKCS12 -storepass:env PASSWORD -alias "$ALIAS" \
    -keyalg RSA -keysize 4096 -validity 18250 -dname "CN=Steuererklaerung"
printf '%s' "$PASSWORD" | gh secret set ANDROID_KEYSTORE_PASSWORD -R "$REPO"
base64 -w0 "$FILE" | gh secret set ANDROID_KEYSTORE_BASE64 -R "$REPO"

keytool -list -v -keystore "$FILE" -storepass:env PASSWORD | grep "SHA256:"
echo "The key is in $FILE, its password in the keyring. Copy both to a safe place now."
