# Android

TeamBin runs on Android from the same React and Rust code base. The Android
project lives in `src-tauri/gen/android/` (application ID
`com.teambin.desktop`, `minSdk` 24).

The Android project is committed, including hand-written Kotlin in
`app/src/main/java/com/teambin/desktop/` (`MainActivity.kt`,
`NotificationBridge.kt`, `NotificationAlarmReceiver.kt`). Its own
`.gitignore` files exclude build output, generated sources, `local.properties`,
and signing files; never commit a keystore, `key.properties`, or
`keystore.properties`. Only
`src-tauri/gen/schemas/` is ignored at the repository root.

## Prerequisites

- Java 17
- Android SDK with `ANDROID_HOME` set, and the NDK (tested with
  `27.1.12297006`)
- Rust targets:

  ```sh
  rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android
  ```

## Build and run

```sh
npm run android               # dev build on a USB-debugging device or emulator
npm run tauri -- android build --debug --target aarch64 --apk   # what CI runs
npm run android:build:arm64   # release APK for aarch64
npm run android:build         # aarch64 + armv7
```

## Release signing

Release builds are signed with a keystore you keep outside the repository.

1. Create a keystore once:

   ```sh
   keytool -genkey -v -keystore ~/teambin-release.jks -keyalg RSA -keysize 2048 -validity 10000 -alias teambin
   ```

2. Create `src-tauri/gen/android/keystore.properties` (ignored by git), which
   `app/build.gradle.kts` reads:

   ```properties
   storePassword=<password>
   keyPassword=<password>
   keyAlias=teambin
   storeFile=/absolute/path/to/teambin-release.jks
   ```

3. Build with `npm run android:build:arm64` or `npm run android:build`.

## Platform differences

| Area | Desktop | Android |
| --- | --- | --- |
| Tray and quick widgets | `tray.rs`, `tray-popover`, `quick-hud`, `mini-widget` windows | Not compiled (`#[cfg(desktop)]`); widget commands are no-ops. |
| Printing and report folders | `print_webview`, `saved_report_open_folder` | Not available on mobile (`#[cfg(not(desktop))]` fallback / `AppError::Unavailable`). |
| External links | `open_external_url` via `open` / `explorer` / `xdg-open` | Android `ACTION_VIEW` intent through JNI. |
| Credentials | Encrypted vault, with one-time migration from the OS keychain | Encrypted vault only (`keyring` is not a dependency). |
| Notifications | OS toast from the dispatch loop | Notification channels, exact alarms, and runtime permission via the JNI bridge (`jni`, `ndk-context`) and Kotlin classes. |
| Sync | Long-running LAN server, beacon, and `iroh` endpoint | Same code, but Android Doze limits background sockets; sync catches up on launch and resume. |
| Layout | Desktop shell | `src/styles/mobile.css` (`900px`/`768px` breakpoints, safe-area insets), `CalendarMobileView`. |

## Rules for cross-platform code

- Gate desktop-only Rust with `#[cfg(desktop)]` and provide a
  `#[cfg(not(desktop))]` fallback that returns `Unavailable` or does nothing.
- Use `#[cfg(target_os = "android")]` only for Android-specific bridges.
- The `ring` rustls provider is installed at the start of `run()`; `iroh`
  pulls in `rustls` without a default provider, and Android's dev proxy panics
  without it. Do not remove that line.
- Replace hover-only or drag-only interactions with touch-friendly controls
  and keep targets at least 44 px.
