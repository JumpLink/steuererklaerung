# Releasing the Android app

The APK is one more file of a release: `package-android` in [release.yml](../../.github/workflows/release.yml)
builds it, starts it on an emulator and attaches it to the draft. The
[project page](https://jumplink.eu/steuererklaerung/) lists what the newest release has, so it needs no change.
Nothing else is published: no Google Play, no F-Droid.

The version is the one in `app/package.json`. Android compares the code made from it: 0.12.3 is 1203.

## The signing key

Android installs an update only when it is signed with the key of the version before. **When the key is lost,
everybody has to remove the app, with its data, to get a new version.** When somebody else has it, they can make
an update that Android accepts.

Once, on the maintainer's computer:

```sh
sh app-android/signing-key.sh ~/somewhere/outside/the/repository
```

It makes the key, puts the password into the keyring and both into the secrets of the repository
(`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`). GitHub does not give secrets back, so keep the file and
its password in a second place, for example in a password manager.

The certificate of the key made on 2026-12-29 has this SHA-256, which `apksigner verify --print-certs` shows for a genuine APK:

```
CE:64:ED:34:6F:F5:F3:77:3B:C3:D3:AE:D7:87:4E:44:E8:93:18:C5:9A:51:C2:0A:F6:5E:9C:D7:40:A4:17:78
```

A release without the key fails and stays a draft. A run of the workflow by hand signs with a key it throws away.

## Licence texts

The package holds `assets/licenses.txt` with the text of every part ([licenses.ts](../../app-android/licenses.ts)).
The build makes it from what is in the bundle and stops when a part has no text; then it goes into `app-android/licenses/`.

## Try it

```sh
cd app-android
export ANDROID_KEYSTORE=/tmp/trial.jks ANDROID_KEYSTORE_PASSWORD=throwaway   # a trial key, alias steuererklaerung
npm run build:release
APK=platforms/android/app/build/outputs/apk/release/app-release.apk npm run test:start   # removes the app first
```

## Installing it

A person downloads the APK on the phone and opens it; Android then asks once whether the browser may install apps.
Android 7 or newer, 64 bits. The app does not look for updates: a new version is installed the same way and keeps the data.
