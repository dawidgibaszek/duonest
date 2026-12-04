---
title: Android release
tags:
  - duonest
  - release
  - android
---

# Android release

DuoNest hosts a signed Android APK on `duonestapp.pl`. Start **Android release APK** in GitHub Actions on `main`. The build job produces an unsigned APK and runs Android unit tests. A separate job verifies the artifact checksum, package and signing certificate. Download the `duonest-android-signed` artifact for publication. [Workflow](../../.github/workflows/android-release.yml)

The shared release key is held in Secret Manager in project `duonest-38dc2`. The signing job uses short-lived federation scoped to this repository, workflow, manual dispatches on `main` and the `android-release` environment. The build job uses the Android Maps configuration without access to the release key. Keep the signing job and its secret version pinned. Use this same key on every release and keep any recovery copy encrypted and outside the repository. Treat a rotation as a separate user-approved release decision.

If GitHub Actions is unavailable, an authorized release operator can sign on any workstation using the same secret. Install the Android SDK Build Tools 36.0.0 and Java 21, set `ANDROID_HOME` and `JAVA_HOME`, and authenticate the Google Cloud CLI. Build the unsigned APK with `npm run android:build` followed by Gradle `:app:assembleRelease`. Use a direct pipe to the signer so the secret is kept out of the terminal output.

```bash
gcloud secrets versions access 1 --secret=duonest-android-release-signing --project=duonest-38dc2 \
  | node scripts/sign-android-release.mjs android/app/build/outputs/apk/release/app-release-unsigned.apk .codex/local/release
```

## Publish a new APK

1. Increase `versionCode` in [Gradle](../../android/app/build.gradle) and decide whether to increase `versionName`. Verify the intended build is newer than the live APK.
2. Verify the signed artifact with `apksigner verify --verbose --print-certs` and `aapt dump badging`. Compare the SHA-256 certificate with the workflow pin and verify that the package is `com.belka.duonest`.
3. Upload the APK to `releases/android/` in `duonest-38dc2.firebasestorage.app` with its versioned filename. Update the [download page](../../components/DuoDownload.vue), [Hosting redirect](../../firebase.json) and [Storage read rule](../../storage.rules). Keep the previous download available during the cutover.
4. Verify the new link anonymously on `duonestapp.pl` and compare the SHA-256 of the downloaded APK with the signed artifact. Publish the Android minimum build in Remote Config only after this check. Remove obsolete Storage objects after the cutover when the user has authorized removal.

Build 6 uses a new signing key. An installation of build 5 from the earlier beta requires a clean install of build 6. The cert registration and the live APK must use the same signer for Firebase Auth, Maps and App Check. Test these on a device for any future signer change. See [[DEVELOPMENT]] for local build checks.
