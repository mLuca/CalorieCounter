# Architecture & Design Decisions

This document catalogues the key architectural choices, security guarantees, data flow, and extensibility boundaries of **CalorieCounter**.

## 1. Platform Strategy (Web + Android from a Single Codebase)

- **Stack**: React 19 + TypeScript + Vite + Tailwind CSS + Capacitor 7 + PWA (`vite-plugin-pwa`).
- **Why**:
  - Runs natively as a responsive Progressive Web App (PWA) in desktop and mobile browsers.
  - Packages directly into a native Android app via `@capacitor/android` (`npm run cap:sync`) with `androidScheme: 'https'`, ensuring Web Crypto API (`crypto.subtle`) and camera APIs (`navigator.mediaDevices.getUserMedia`) behave consistently in Android WebView.
  - **PWA Service Worker Isolation (`src/services/pwaServiceWorker.ts`, `MainActivity.java`)**: `vite-plugin-pwa` uses `injectRegister: false` so the Workbox Service Worker is registered only on Web browsers—never inside Capacitor native WebViews (where assets are already bundled in the APK). On Android launch, any legacy Service Worker and Workbox caches are evicted without touching IndexedDB so APK updates take effect immediately.
  - **Android Edge-to-Edge & Safe Areas**: Targets SDK 35 (Android 15+), where edge-to-edge rendering is enforced by default. `capacitor.config.ts` sets `android.adjustMarginsForEdgeToEdge: 'force'`, and `MainActivity.java` explicitly applies `WindowInsetsCompat` (`systemBars | displayCutout` plus `ime` bottom insets) to the WebView so the area behind the transparent system bars shows the window background. `MainActivity` sets that background and the icon contrast (`WindowInsetsControllerCompat`) to match the theme selected in the app, which the web app reports through `SystemBarsPlugin` (`src/services/systemBarsService.ts`). Only the `system` theme follows the night mode of Android. Launch themes and runtime share the colors in `values/colors.xml`. `@capacitor/status-bar` is not used because on Android 15+ it can change neither the background nor the navigation bar. CSS `env(safe-area-inset-*)` utilities additionally protect standalone PWAs on notched devices.
- **Barcode Scanning**: Uses the industry-standard `html5-qrcode` library configured for EAN-13, EAN-8, UPC-A, UPC-E, and Code 128, with an automatic manual barcode input fallback when camera access is unavailable or denied. `html5-qrcode` throws synchronously when stopped before it is running, so `BarcodeScannerModal` releases it through one guarded helper, and also turns the camera off when permission is granted only after the scanner was closed.
- **Single-Source App Versioning**: `package.json` `version` (`MAJOR.MINOR.PATCH`) is the only place the version is edited. `vite.config.ts` injects it into the web bundle as `__APP_VERSION__` (shown at the bottom of the Preferences page), and `android/app/build.gradle` reads the same file to set `versionName` (the semver string) and `versionCode` (`MAJOR × 10000 + MINOR × 100 + PATCH`, so every bump is automatically a valid Android upgrade).

## 2. Encrypted Local-First Storage & Future Web Database Migration

### Encryption-at-Rest Model (`src/services/crypto.ts`, `src/services/profileService.ts`)

Every piece of user-specific data—username, preferences, calorie limit, language, theme, sound preference, and full daily meal history—is encrypted before reaching persistence:

1. **Key Derivation**: `PBKDF2-SHA256` (600,000 iterations as recommended by OWASP, 16-byte random per-profile `keySalt`) derives a non-extractable 256-bit `AES-GCM` `CryptoKey` directly from the user's password via the standard **Web Crypto API**.
   - **Raising the cost**: Each record stores its own iteration count, so older profiles and backups keep opening. A profile with a lower count gets a new, stronger key at the next sign-in with the password, the only moment it is known (`ProfileService.signIn()`). If that fails, the user is signed in with the old key and it is tried again next time. The remembered key is updated; biometric login held the old key, so it is removed and offered again before the app goes on. Whoever only uses biometrics or "Remember me" keeps the old cost until then. Other tabs with the old key have to sign in again once.
   - **Usernames** are hashed with 150,000 iterations (`usernameIterations`, absent on older records), because a lookup hashes the typed name once per stored profile.
2. **Authenticated Encryption**: The serialized `UserProfileData` JSON payload is encrypted with `AES-256-GCM` using a **fresh 96-bit random IV** generated on every save. Because AES-GCM is authenticated (AEAD), authenticating with the wrong password or tampering with stored ciphertext fails tag verification automatically—no password hash is ever stored outside the encrypted payload.
3. **Zero Plaintext Usernames in Profile Storage**: To support multi-user profile lookup and duplicate-username checks without leaking usernames inside `StorageAdapter`, each encrypted record stores a separately salted `PBKDF2-SHA256` digest of the normalized username (`usernameSalt` + `usernameHash`). A lightweight device-local preference (`src/services/sessionStorage.ts`) separately remembers only the last signed-in username and the last used language, unencrypted, so the login screen can prefill the name, focus the password field directly on launch, and appear in the right language.
4. **Session & Convenience Unlock Modes**:
   - **Web "Remember me"** (`IndexedDbRememberedSessionStorage`): Optionally persists the derived **non-extractable** `CryptoKey` directly in IndexedDB (structured clone) so reopening the webpage unlocks the profile directly without ever storing the user's plaintext password. Signing out clears the stored key immediately.
   - **Android Biometrics** (`BiometricAuthPlugin.java` + `src/services/biometricService.ts`): Available strictly in Android-app mode on a per-profile basis (offered after registration, a restore or a password change, and toggleable in Settings). Uses AndroidX `BiometricPrompt` with `CryptoObject` backed by per-profile `AndroidKeyStore` AES-256-GCM keys (`setUserAuthenticationRequired(true)`). Dismissing or pressing Back closes the biometric dialog cleanly and focuses the password input + opens the soft keyboard.

### Swappable Storage Adapter (`src/services/storage/StorageAdapter.ts`)

Persistence is isolated behind a minimal async interface:

```ts
export interface StorageAdapter {
  listProfiles(): Promise<EncryptedProfileRecord[]>;
  getProfile(id: string): Promise<EncryptedProfileRecord | null>;
  saveProfile(record: EncryptedProfileRecord): Promise<void>;
  updateProfile(record: EncryptedProfileRecord, expected: ProfileVersion): Promise<void>;
  deleteProfile(id: string): Promise<void>;
  countProfiles(): Promise<number>;
}
```

- **Guarded Updates (`updateProfile`)**: Every save only succeeds if the stored profile is still the version (`keySalt` + `iv`) the session is based on. The check and the write share one transaction (encryption happens before it, because IndexedDB transactions end as soon as they are idle). Every password change or restore creates a new `keySalt`, so a session opened earlier gets a `StaleSessionError` and can neither undo them nor bring back a deleted profile. Every save creates a new random `iv`, so it doubles as the revision: if only the `iv` differs, another tab has saved, and `RevisionConflictError` makes the caller load that version first. A separate counter would add nothing, and would miss saves by a tab still running an older app version.
- **Current Default**: `IndexedDbStorageAdapter` backed by `idb` (browser & Android WebView IndexedDB), avoiding `localStorage`'s 5 MB quota and supporting large multi-year histories.
- **Test Adapter**: `MemoryStorageAdapter` for fast, deterministic unit and UI tests.
- **Future Remote Database Migration**: Because every method is asynchronous and exclusively reads/writes opaque `EncryptedProfileRecord` envelopes (with `id` and `updatedAt`), switching to a web database (REST API, PostgreSQL/Supabase, Firebase, etc.) only requires implementing `StorageAdapter` and returning it from `createDefaultStorageAdapter()`—automatically providing end-to-end encrypted cloud storage with zero UI changes.

### Backup, Password Change & Deletion

- **Backup Format (`src/services/backup.ts`)**: A JSON envelope (`format`, `version`, `appVersion`, `createdAt`, key derivation parameters, IV, ciphertext) around the profile, encrypted with the profile's own key. No separate password is needed, and username, username hash and profile ID are only inside the ciphertext. After a password change, older backups still need the old password. A backup is created from memory, so it works even while saving fails, and it is opened again before it is handed out.
- **Checks before Restoring (`src/services/profileSchema.ts`)**: File size (before reading), format version, limits for the key derivation cost (a manipulated file could otherwise block the app), and the complete structure with `zod`. Usernames must be valid; damaged settings and negative amounts are corrected instead of refusing the meals. Fields added after version 1.0.0 are optional and unknown fields are kept. **When `UserProfileData` changes, the schema has to change with it**: new fields must be optional, and an incompatible change needs a new `schemaVersion`.
- **Conflicts**: A profile that is not on the device is added with its ID. The same profile can be replaced after confirmation, but only if it is the active one or the backup's password opens it too. If the name belongs to a different profile, or the user wants to keep both, the backup becomes a copy with a new name and ID. Restored profiles always get fresh salts and the current key derivation cost. Like a sign-in without "Remember me", a restore clears the remembered key (web), and it removes the profile's biometric enrollment and offers to set it up again (Android).
- **Password Change**: The newest profile is encrypted with a new salt and key and replaces the old record in a single write. Only then is the remembered key updated (web) or the biometric enrollment removed and offered again (Android), so a failure leaves every old sign-in method intact.
- **Deletion**: Requires the password. The record is deleted first, then the remembered key, biometric enrollment and last username, each only if it belongs to this profile.
- **Remembered Keys and Enrollments** are removed when they no longer fit the profile (`InvalidCredentialsError`), never because of a temporary storage error.
- **Saving Files (`src/services/backupFileService.ts`, `BackupFilePlugin.java`)**: Browsers download the file. The Android WebView ignores downloads, so a small plugin opens the system's "Save as" dialog (`ACTION_CREATE_DOCUMENT`), which needs no permission and, unlike `@capacitor/share`, reports whether the file was written. The contents are sent in a second call, because Capacitor adds the arguments of a call that opens another screen to the saved app state, which is limited to about 1 MB. Restoring uses a normal file input, without a type filter on Android because storage providers often do not know the type.

## 3. Open Data Food Finder (`src/services/foodFinder.ts`)

- Targets German consumers first by querying the **Open Food Facts Germany** REST API (`https://de.openfoodfacts.org/api/v2/product/{barcode}.json`), with automatic fallback to `https://world.openfoodfacts.org/api/v2/product/{barcode}.json`.
- Prioritizes German product names (`product_name_de` → `product_name` → `generic_name_de` → `generic_name`).
- Normalizes nutrients to per-`100g` values (`energy-kcal_100g`, `carbohydrates_100g`, `proteins_100g`, `fat_100g`), including automatic `kJ → kcal` conversion (`÷ 4.184`) when labels only list kilojoules. Only fields with an explicit `_100g` or `_serving` suffix are read; the unsuffixed ones hold whatever the label was entered with, often a serving. A nutrient given for just one of the two is converted if the serving weight is known.
- **Unknown is not zero**: Nutrients the database lacks (or reports as negative) are left out of `NutrientValues` instead of becoming 0. `FoodPortionPage` leaves such fields empty and marked; if saved like that they count as 0 and are listed in `FoodPortion.missingNutrients`.
- **Database Serving / Portion Extraction & Name/Brand Search (`search.openfoodfacts.org`, `de.openfoodfacts.org` & `world.openfoodfacts.org`)**:
  - Free-text product/brand search queries Open Food Facts' dedicated **Search-a-licious** API (`https://search.openfoodfacts.org/search`, `langs=de` → `langs=en`) first because it responds in milliseconds with full CORS headers and is unaffected by legacy `cgi/search.pl` HTTP 503 outages; legacy `de.openfoodfacts.org/cgi/search.pl` → `world.openfoodfacts.org/cgi/search.pl` remains as a fallback if Search-a-licious fails.
  - Because Search-a-licious returns lightweight product hits without `nutriments` (`nutrientsLoaded: false`), selecting a result fetches authoritative per-100g and serving/portion nutrients via `/api/v2/product/{barcode}.json` (DE → World fallback) while preserving the underlying `FoodPortionPage` state if the user backs out during loading.
  - HTML character entities (e.g., `&quot;`, `&amp;`, `&ouml;`) returned by Open Food Facts are decoded via `entities/decode` before displaying or caching, and lookup failures are classified into distinct server-unavailable (`HTTP 5xx/429`), timeout (`AbortController`), offline, and unreachable error states.
  - Resolves `nutrientsPerPortion` from explicit `*_serving` nutriments when present, or derives it per nutrient from `nutrientsPer100g × (servingQuantity / 100)` when a gram/ml serving size is available. On `FoodPortionPage`, a search button next to the food name field opens a scrollable overlay (`Name (Brand)`) that locks background scroll and can be dismissed via Android Back/Escape without altering the underlying form state. Barcode/database items with portion data preselect `Portion` (`amount = 1`), while items without portion data preselect `100g` and deactivate `Portion` functionally and visibly.
- **Encrypted Local Food Cache & Autocomplete (`src/services/foodCache.ts`, `FoodPortionPage.tsx`)**: Every food used in a meal (barcode-scanned or manually entered) is cached inside the user's encrypted `UserProfileData.foodCache` (keyed by `barcode:<ean>` or `manual:<normalizedName>`). Typing in `FoodPortionPage` displays a case-insensitive substring autocomplete dropdown. Selecting a barcode-cached item fills in the cached values at once and then refreshes them from Open Food Facts (they simply stay if offline); any edit made meanwhile cancels the refresh; selecting a manual item populates the last inputted unit and nutrients, and any subsequent nutrient edit overwrites that manual cache entry on save. Only saving a portion with new or changed food data updates the cache; viewing or renaming a meal, saving it as a favourite, or changing just an amount never does, because older meals may hold outdated nutrients. Profiles from before the cache existed get one built from their history once, when they are unlocked (`ProfileService`).
- **Link to the Database Product (`FoodPortionPage.tsx`)**: A food with a `barcode` is linked to a database product, shown as a removable chip. `dbName` and `hasCustomNutrients` record what the user changed (older entries are compared with the stored database values instead). A refresh never replaces a custom name or custom nutrients; it offers the database values instead, and accepting them keeps the name. Changing both the name and a nutrient the database knows makes it a different food, so the link and all database data are dropped. This is derived while typing, so undoing a change restores the link.

## 4. Nutrition Domain & Unit Conversions (`src/services/nutrition.ts`)

- Reference units supported on `food-portion-page`:
  - `100g` (preselected default; user enters grams, scaled by `amount / 100`)
  - `cup` / `Tasse` (user enters cup count, scaled by `amount`, conversion equivalent `240g`)
  - `tbsp` / `Esslöffel` (user enters tablespoon count, scaled by `amount`, conversion equivalent `15g`)
  - `portion` / `Portion` (user enters portion count for whole meals/recipes, scaled by `amount`; preserves entered nutrient values 1:1 when switching to/from other units since portions have no fixed gram weight)
- **Exact values behind rounded inputs (`src/services/nutrientForm.ts`)**: Inputs show at most two decimals, but unit switches and saved portions use exact values kept next to the text, so switching back and forth or reopening an entry never changes a number. Editing one nutrient replaces only that value. For database foods, a correction is carried over between `portion` and the weight units when the weight of the portion is known.

## 5. Routing, Saving & State Management (`src/context/AppContext.tsx`, `src/App.tsx`)

| Route | Page | Purpose |
|---|---|---|
| `/auth` | `AuthPage` | Welcome onboarding (when 0 profiles exist) or sign-in |
| `/switch-user` | `AuthPage` (`switchMode`) | Password-protected switching to another profile or creating a new one |
| `/restore` | `RestoreBackupPage` | Restore a backup, with or without being signed in |
| `/day/:dateKey` | `DailyTrackingPage` | Daily calorie & macro breakdown, day navigation (clamped to today), meal list, multi-add favourite picker |
| `/day/:dateKey/meal/:mealId` | `AddMealPage` | Create or edit meal (commits on Back), scan barcode, add/delete food portions with confirmation, save meal as favourite |
| `/day/:dateKey/meal/:mealId/portion/:portionId` | `FoodPortionPage` | Configure food name, search Open Food Facts by name/brand, select unit/amount/nutrients; saves explicitly via Apply button; delete with confirmation |
| `/favorites` | `FavoritesPage` | Dedicated manager for saved favourite meals (search, create, edit, delete with confirmation) |
| `/favorites/:favoriteId` | `AddMealPage` (`mode="favorite"`) | Create or edit a favourite meal template reusing the full meal & barcode-scanning editor |
| `/favorites/:favoriteId/portion/:portionId` | `FoodPortionPage` (`mode="favorite"`) | Configure food portions inside a favourite meal template |
| `/calendar` | `CalendarPage` | Monthly visual overview (green/red/unmarked), year dropdown, no future navigation |
| `/settings` | `SettingsPage` | Calorie limit (saved on blur, Enter or leaving, never per keystroke), DE/EN language, Light/Dark/System theme, sound effects toggle, saving a backup |
| `/settings/password` | `ChangePasswordPage` | Change the password of the active profile |
| `/settings/delete` | `DeleteProfilePage` | Delete the active profile after confirming with the password |

- **Sequential Encrypted Writes (`src/services/saveQueue.ts`)**: `SaveQueue` holds the open session, applies edits to it immediately and runs one write at a time. Each write stores the whole profile with its own key and record metadata, so it covers all earlier edits. Editor pages navigate right after an edit instead of waiting for the write, so a slow save can never pull back a user who has moved on.
- **Several Browser Tabs (`src/services/tabSyncService.ts`)**: Edits are functions that `SaveQueue` keeps until they are stored. If another tab has saved meanwhile, the newest version is loaded, the kept edits are applied to it and the save is repeated, up to five times; after that it counts as a failed save. Edits must therefore be repeatable: new IDs, copies and name drafts are created before the edit, not inside it, and renaming a meal or favourite never touches its foods. After each save, a `BroadcastChannel` message with only the profile ID tells other tabs to reload; hidden tabs do so when the user returns, which also works without `BroadcastChannel`. A reload keeps unsaved edits and a reported failure. If two tabs change the *same* value, the later save wins.
- **Failed Saves**: `SaveQueue` never rejects; it keeps the unsaved edits and reports the failure. The change stays on screen, `SaveErrorBanner` offers a retry, success sounds are replaced by the error sound, and the banner disappears as soon as any later save succeeds.
- **Account Changes**: Restore, password change and deletion run as `SaveQueue.runExclusive()` tasks, between two saves, including the update of remembered keys and enrollments. Edits made while a new key is derived are stored with it (`SaveQueue.store()`), and so are edits another tab saves meanwhile; the slow derivation is never repeated. Signing out waits for the task as well.
- **Outdated Sessions**: `StaleSessionError` drops the edits and shows `StaleSessionDialog`, because a retry can never succeed. Other tabs notice a password change, restore or deletion through the same message as a save and show the dialog at once. The remembered key is kept, as it is shared by all tabs and may already be the new one.
- **Leaving a Profile (Sign Out, Switch User, biometric unlock)**: Pending writes are always flushed first, *before* a stored profile is read, so signing in again as the same user cannot load outdated data. If saving still fails, `UnsavedChangesDialog` lets the user retry, stay, or explicitly discard the changes, so broken storage never traps anyone.
- **Current Day (`src/hooks/useToday.ts`)**: "Today" is re-checked by a midnight timer and whenever the page becomes visible, gets focus, or the Android app resumes, because timers are suspended in the background. The day being viewed never changes on its own.
- **Overlays (`src/hooks/useOverlay.ts`)**: Full-screen overlays share one hook that blocks scrolling behind them and closes them with Escape. Callbacks that effects use are kept in a ref by `useLatestRef`, which is updated after rendering, so a new callback never restarts the effect.
- **Error Boundaries (`src/components/ErrorBoundary.tsx`)**: `RouteErrorBoundary` sits below `AppProvider`, so a broken page can be left without losing the session; an outer boundary around the whole app offers a reload.
- **Favourite Meals (`src/services/favoriteMeals.ts`, `FavoritesPage`, `FavoritePickerModal`, `SaveFavoriteModal`)**:
  - Stored encrypted inside `UserProfileData.favoriteMeals` as reusable templates (`id`, `name`, `portions`, timestamps).
  - Adding a favourite to a day creates an **independent deep copy** (fresh meal and portion IDs) so editing a logged meal or updating a favourite later never alters historical records. The picker's per-row `+` button inserts copies immediately without closing the overlay so multiple favourites can be added in one session.
  - Imported meals carry `Meal.isUnmodifiedFavorite = true`, rendering an **outlined star** in front of the meal name on `DailyTrackingPage` until the user edits the meal in any way (renaming it or adding/modifying/removing a portion), at which point the star disappears. Merely inspecting the meal preserves the star.
  - A new favourite is a draft in `AppContext` (memory only) until the user leaves the editor with a valid name and any name conflict is resolved, so neither nameless nor duplicate entries reach the list. It can be discarded from the editor.
  - Saving a meal as a favourite always prompts for a name and checks for conflicts case-insensitively: identical name + identical items/portions displays an informational notice without creating a duplicate, while identical name + differing items/portions asks the user whether to overwrite.
- **Explicit Save on `FoodPortionPage` (`Apply` button)**: Changes on `FoodPortionPage` are persisted only when the user presses the **Apply** button at the bottom. Navigating back discards unsaved edits (and creates no meal when entered via `+` without a food name). When editing an existing food item and clearing its name, the name input displays a red border and red required-name placeholder while **Apply** is functionally and visually disabled.
- **Default Meal Naming (`AddMealPage`, `AppContext`)**: When the user leaves the meal name blank (neither typing a custom name nor choosing a preset such as *Frühstück* / *Snack*), `Meal.isAutoNamed` is set to `true`: meals containing exactly 1 food item default to that food item's name, while meals with 0 or 2+ food items default to the generic localized `"Mahlzeit <Number>"` / `"Meal <Number>"` (updating dynamically if portions are added or removed). `src/services/mealNaming.ts` holds the rule: a meal keeps the number it has, and a new number starts at the meal's position and skips numbers in use, recognizing the generic names of all languages. Entering any custom text or selecting a preset clears `isAutoNamed` and preserves the user's exact meal name. Text typed but not yet committed is kept as a draft in `AppContext`, survives opening, editing or deleting a food item, and takes precedence over the stored name; leaving a meal whose name is unchanged saves nothing.
- **Android Hardware Back Button / Gesture Hierarchy (`@capacitor/app`, `src/services/appNavigationService.ts`, `useHardwareBackButton`)**:
  - Uses `@capacitor/app`'s AndroidX `OnBackPressedDispatcher` integration with a LIFO handler stack (handlers register once and are not re-ordered by later state changes) so modals (`ConfirmDialog`, `BarcodeScannerModal`) and child pages (`FoodPortionPage → AddMealPage → DailyTrackingPage`, `CalendarPage → DailyTrackingPage`, `SettingsPage → DailyTrackingPage`, `Switch User → previous page`) unwind cleanly up the hierarchy while running their normal save/cleanup handlers.
  - Once logged in, `DailyTrackingPage` acts as the root view (never returning to Login via hardware Back): the first Back press displays a fading `ExitBackToast` overlay for 2 seconds, and a second Back press within 2 seconds exits the app via `App.exitApp()`. When logged out on `/auth`, hardware Back closes the app directly (while an active native `BiometricPrompt` intercepts Back natively to fall back to password input).

## 6. Localization, Theming & Audio

- **i18n**: `i18next` + `react-i18next` with German (`de`, default) and English (`en`) resource modules plus matching `date-fns` locales (`de`, `enUS`).
- **Theming**: Tailwind CSS v4 class-based dark mode controlled by `light`, `dark`, or `system` (`prefers-color-scheme` media listener).
- **Sound Effects**: Lightweight Web Audio API synthesizer (`src/services/sound.ts`) requiring zero bundled audio binaries and strictly gated by the `soundEnabled` user preference.

## 7. Testing Strategy

- **Runner**: Vitest + jsdom + React Testing Library + `@testing-library/user-event`.
- **Coverage**:
  - Cryptographic primitives (AES-GCM, IV rotation, wrong password rejection, no plaintext leakage)
  - Encrypted multi-user profile service & storage isolation
  - Nutrition math, unit conversions, and calendar day status
  - Open Food Facts lookup, DE → World fallback, kJ → kcal conversion, error handling
  - Date formatting, future-date/month/year clamping, Monday-first calendar grid
  - Sound service toggle gating
  - End-to-end UI feature tests covering onboarding, barcode scan → portion save, meal CRUD with delete confirmations, preferences, calendar navigation, and password-protected user switching.
  - Regression tests for nutrition data: missing and per-serving values, lossless unit switching, linked foods and refreshes (`nutrientForm.test.ts`, `LinkedFoods.test.tsx`)
  - Backup format, restore conflicts, password change and deletion, including failed saves, simultaneous edits and changes from another tab (`MultipleTabs.test.tsx` runs the app twice on one storage). `StorageAdapter.test.ts` runs against `MemoryStorageAdapter` and, with `fake-indexeddb`, the real `IndexedDbStorageAdapter`
  - Regression tests for data loss: failed, delayed and queued saves, sign-out and user switching, meal name drafts, food cache protection, date rollover, and scanner shutdown with the real `html5-qrcode` library (`src/test/mountSeeded.tsx` provides a signed-in app with controllable storage)
- **Static checks**: ESLint (`eslint.config.js`) with the TypeScript and React hooks rules; `exhaustive-deps` is an error. `set-state-in-effect` is off because it only points out an extra render.
- **Instrumented Android test (`MainActivityTest`)**: Starts the packaged app and checks that the web app appears and the system bars follow its theme. It runs only on an emulator, because Gradle uninstalls the app afterwards.
- **Continuous Integration (`.github/workflows/ci.yml`)**: Runs automatically on pull requests targeting `main` and pushes to `main` via two parallel jobs — **Test & Web Build** (`npm run lint` + `npm test` + `npm run build`) and **Android Debug Build** (`npm run cap:sync` + `./gradlew assembleDebug :app:assembleDebugAndroidTest`, which only compiles the instrumented test, uploading `calorie-counter-debug-apk` as a downloadable artifact).
