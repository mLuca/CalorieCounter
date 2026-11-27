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

The native Capacitor Android project is configured in `android/` (including `CAMERA` permission for barcode scanning). To rebuild and open it in Android Studio:

```bash
npm run cap:sync           # Build web bundle and sync into android/
npm run cap:open:android   # Open android/ in Android Studio
```

See [ARCHITECTURE.md](./ARCHITECTURE.md) for detailed architecture and design decisions.
