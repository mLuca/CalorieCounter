# CalorieCounter

Local-first, AES-256-GCM encrypted calorie and macronutrient tracker designed for web and Android, using **Open Food Facts** open data for barcode lookups (prioritizing German products).

## Features

- **Encrypted Multi-User Profiles**: Password-protected profile setup and switching; usernames, preferences, and meal histories are encrypted locally with PBKDF2-SHA256 + AES-256-GCM behind a swappable `StorageAdapter` (IndexedDB today, ready for a remote web database later).
- **Daily Tracking**: Weekday & date header with day arrows, calendar button, calorie limit progress, carbs/proteins/fats breakdown, meal list with edit-on-click and confirmation-guarded deletion.
- **Barcode Scanner & Food Finder**: Camera barcode scanning (`html5-qrcode`) with manual fallback, querying Open Food Facts Germany (with global fallback) to preconfigure `food-portion-page`.
- **Food Portion Editor**: Supports `100g` (default), `cup` (`Tasse`), and `table spoon` (`Esslöffel`), live macro totals, auto-save on leave, and confirmation-guarded deletion.
- **Visual Calendar**: Month/year navigation restricted to present or past dates, clickable year dropdown, color-coded days (green = within limit, red = over limit, unmarked = no entries).
- **Preferences**: Daily calorie limit, German / English (`i18next`), Light / Dark / System theme, and toggleable synthesized sound effects.

## Development & Testing

```bash
npm install
npm run dev        # Start local web dev server
npm test           # Run full Vitest unit & feature test suite
npm run build      # Type-check and build production web/PWA bundle
```

## Android App (Capacitor)

The native Capacitor Android project is configured in `android/` (including `CAMERA` permission for barcode scanning).

Before building, install **JDK 21 LTS** and the **Android CLI** (`android`, included in the Android SDK Command-line Tools or installable via `winget install --id Google.AndroidCLI` / `brew install android/tap/android-cli`). Android Studio is optional. Configure `JAVA_HOME` to point to JDK 21 and `ANDROID_HOME` to your Android SDK directory, then install the SDK packages used by this project:

```bash
android sdk install platforms/android-35 build-tools/34.0.0 platform-tools
```

`platform-tools` includes `adb`, which is useful for installing the APK on a connected device. To run the full debug build pipeline (`npm test`, `npm run build`, `npm run cap:sync`, and Gradle `assembleDebug`) in one step and print the `adb` streamed install command:

```bash
npm run build_debug_linux    # macOS/Linux (runs scripts/build_debug_linux.sh)
npm run build_debug_win      # Windows (runs scripts\build_debug_win.bat)
```

Or run the individual steps manually:

```bash
npm run cap:sync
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

#### Troubleshooting `adb`

- **Unsigned APK rejected (`INSTALL_PARSE_FAILED_NO_CERTIFICATES`)**: Always build and install the debug-signed `android/app/build/outputs/apk/debug/app-debug.apk` via `assembleDebug` rather than `app-release-unsigned.apk`.
- **Device listed as `unauthorized`**: Unlock the phone and accept the **"Allow USB debugging?"** dialog. If no prompt appears:
  - Switch the USB connection mode in the phone's notification shade to **File transfer (MTP)** or **PTP**.
  - In **Developer options**, tap **Revoke USB debugging authorizations**, toggle **USB debugging** off and back on, replug the cable, and restart the server (`adb kill-server` followed by `adb start-server`).
  - If it still does not prompt, remove cached ADB keys (`~/.android/adbkey*` on macOS/Linux or `$env:USERPROFILE\.android\adbkey*` on Windows), run `adb kill-server`, and run `adb devices` again.
- **`error: more than one device/emulator`**: Run `adb devices -l` to find your phone's serial number and target it explicitly with `-s <serial>` (e.g. `adb -s <serial> install -r ...`), or pass `-d` to target the sole USB-connected physical device when an emulator or wireless debugging target is also attached.

To rebuild and open the project in Android Studio instead:

```bash
npm run cap:sync           # Build web bundle and sync into android/
npm run cap:open:android   # Open android/ in Android Studio
```

See [ARCHITECTURE.md](./ARCHITECTURE.md) for detailed architecture and design decisions.
