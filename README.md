# CalorieCounter

Local-first, AES-256-GCM encrypted calorie and macronutrient tracker designed for web and Android, using **Open Food Facts** open data for barcode lookups (prioritizing German products).

## Features

- **Encrypted Multi-User Profiles**: Password-protected profile setup and switching; usernames, preferences, and meal histories are encrypted locally with PBKDF2-SHA256 + AES-256-GCM behind a swappable `StorageAdapter` (IndexedDB today, ready for a remote web database later).
- **Backup & Restore**: Save a profile to an encrypted file and restore it on any device, also over an existing profile or as a copy. The file can only be opened with the password the profile had when it was saved.
- **Account Management**: Change the password or delete a profile.
- **Daily Tracking**: Weekday & date header with day arrows, calendar button, calorie limit progress, carbs/proteins/fats breakdown, meal list with edit-on-click and confirmation-guarded deletion.
- **Favourite Meals**: Save meals you eat often, add them to a day with one tap, and edit them without changing past entries.
- **Barcode Scanner & Food Search**: Camera barcode scanning (`html5-qrcode`) with manual fallback, and search by product name or brand, both using Open Food Facts Germany (with global fallback). Foods used before are suggested while typing.
- **Food Portion Editor**: Supports `100g` (default), `cup` (`Tasse`), `table spoon` (`Esslöffel`), and `Portion`, with live macro totals and marked missing nutrients. Changes are saved with **Apply**; going back discards them.
- **Visual Calendar**: Month/year navigation restricted to present or past dates, clickable year dropdown, color-coded days (green = within limit, red = over limit, unmarked = no entries).
- **Biometric Unlock (Android)**: Optional sign-in with fingerprint or face recognition.
- **Automatic Lock**: Optionally locks the profile after 5, 15 or 60 minutes without use.
- **Several Browser Tabs**: Changes in one tab appear in the others, and simultaneous edits are merged.
- **Preferences**: Daily calorie limit, German / English (`i18next`), Light / Dark / System theme, and toggleable synthesized sound effects.

## Development & Testing

Requires **Node.js** 22.13 or newer in the 22 series, or 24 and newer.

```bash
npm install
npm run dev        # Start local web dev server
npm test           # Run full Vitest unit & feature test suite
npm run lint       # Check code style and common mistakes with ESLint
npm run typecheck  # Check types only
npm run build      # Type-check and build production web/PWA bundle
```

## Android App (Capacitor)

The native Capacitor Android project is configured in `android/` (including `CAMERA` permission for barcode scanning).

Before building, install **JDK 21 LTS** and the **Android CLI** (`android`, included in the Android SDK Command-line Tools or installable via `winget install --id Google.AndroidCLI` / `brew install android/tap/android-cli`). Android Studio is optional. Configure `JAVA_HOME` to point to JDK 21 and `ANDROID_HOME` to your Android SDK directory, then install the SDK packages used by this project:

```bash
android sdk install platforms/android-35 build-tools/34.0.0 platform-tools
```

`platform-tools` includes `adb`, which is useful for installing the APK on a connected device. To run the full debug build pipeline (`npm run lint`, `npm test`, `npm run build`, `npx cap sync android`, and Gradle `assembleDebug`) in one step and print the `adb` streamed install command:

```bash
npm run build_debug_linux    # macOS/Linux (runs scripts/build_debug_linux.sh)
npm run build_debug_win      # Windows (runs scripts\build_debug_win.bat)
```

Or run the individual steps manually:

```bash
npm run cap:sync              # Builds the web bundle and syncs it into android/
cd android
./gradlew assembleDebug       # macOS/Linux
.\gradlew.bat assembleDebug   # Windows PowerShell
```

The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`.

### Installing on a Device with `adb`

1. **Enable USB debugging on your Android device**:
   - Open **Settings → About phone** and tap **Build number** 7 times to enable Developer options.
   - Open **Settings → System → Developer options** and enable **USB debugging**.
   - Connect the phone with a data-capable USB cable and tap **Allow** on the **"Allow USB debugging?"** prompt.
2. **Verify the connection**:
   If `platform-tools` is not on your `PATH`, invoke `adb` via `ANDROID_HOME` (open a new terminal after setting `ANDROID_HOME`, e.g. `C:\Users\<user>\AppData\Local\Android\Sdk` on Windows):

   ```bash
   # macOS/Linux
   "$ANDROID_HOME/platform-tools/adb" devices -l
   ```

   ```powershell
   # Windows PowerShell
   & "$env:ANDROID_HOME\platform-tools\adb.exe" devices -l
   ```

   Confirm your phone is listed with status `device`.
3. **Install the debug APK** (from the repository root):

   ```bash
   # macOS/Linux
   "$ANDROID_HOME/platform-tools/adb" install -r android/app/build/outputs/apk/debug/app-debug.apk
   ```

   ```powershell
   # Windows PowerShell
   & "$env:ANDROID_HOME\platform-tools\adb.exe" install -r android\app\build\outputs\apk\debug\app-debug.apk
   ```

   (`-r` updates an existing installation while keeping app data. Alternatively, run `./gradlew installDebug` or `.\gradlew.bat installDebug` inside `android/` to build and install in one step.)

#### Keep your data when updating

> **Do not uninstall the app to solve an installation problem.** All profiles are stored only on the phone, and uninstalling or clearing the app's storage deletes them for good. If there is no other way, save a backup of every profile first (**Preferences → Save backup**) and check that the files are outside the app, for example in Downloads.

- **`INSTALL_FAILED_UPDATE_INCOMPATIBLE`**: The APK is signed with a different key than the installed app. Debug keys are created per computer (`~/.android/debug.keystore`), so an APK from another computer or from GitHub Actions cannot update your installation. Build it on the computer you used before. Keep a copy of that keystore file: without it, installed apps can no longer be updated.
- **Instrumented Android tests** (`connectedDebugAndroidTest`) uninstall the app afterwards. Run them only on an emulator, see below.

#### Troubleshooting `adb`

- **Unsigned APK rejected (`INSTALL_PARSE_FAILED_NO_CERTIFICATES`)**: Always build and install the debug-signed `android/app/build/outputs/apk/debug/app-debug.apk` via `assembleDebug` rather than `app-release-unsigned.apk`.
- **Device listed as `unauthorized`**: Unlock the phone and accept the **"Allow USB debugging?"** dialog. If no prompt appears:
  - Switch the USB connection mode in the phone's notification shade to **File transfer (MTP)** or **PTP**.
  - In **Developer options**, tap **Revoke USB debugging authorizations**, toggle **USB debugging** off and back on, replug the cable, and restart the server (`adb kill-server` followed by `adb start-server`).
  - If it still does not prompt, remove cached ADB keys (`~/.android/adbkey*` on macOS/Linux or `$env:USERPROFILE\.android\adbkey*` on Windows), run `adb kill-server`, and run `adb devices` again.
- **`error: more than one device/emulator`**: Run `adb devices -l` to find your phone's serial number and target it explicitly with `-s <serial>` (e.g. `adb -s <serial> install -r ...`), or pass `-d` to target the sole USB-connected physical device when an emulator or wireless debugging target is also attached.

### Instrumented Android Test

Checks that the packaged app starts and that the native code works. CI only compiles it.

> **Never run it with your own phone connected.** Gradle runs it on every connected device and uninstalls the app afterwards, which deletes all profiles.

Start an emulator, make sure `adb devices` lists nothing else, and run inside `android/`:

```bash
./gradlew :app:connectedDebugAndroidTest       # macOS/Linux
.\gradlew.bat :app:connectedDebugAndroidTest   # Windows PowerShell
```

### Android Studio

To rebuild and open the project in Android Studio instead:

```bash
npm run cap:sync           # Build web bundle and sync into android/
npm run cap:open:android   # Open android/ in Android Studio
```

See [ARCHITECTURE.md](./ARCHITECTURE.md) for detailed architecture and design decisions.

## Licence

The source code is available under the [MIT License](./LICENSE).

Product and nutrition data comes from [Open Food Facts](https://world.openfoodfacts.org) and is not covered by that licence. The database is available under the [Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/1-0/), and its individual contents under the [Database Contents License (DbCL)](https://opendatacommons.org/licenses/dbcl/1-0/).
