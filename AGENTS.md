# Agent Guidelines for CalorieCounter

## Build & Verification Workflow
- After making changes, verify them by running the full platform debug build script instead of invoking tests, web builds, Capacitor sync, and Gradle separately:
  - **Windows**: `npm run build_debug_win`
  - **Linux / macOS**: `npm run build_debug_linux`
- Running this script executes `npm test`, `npm run build`, `npm run cap:sync`, and Gradle `assembleDebug`, verifying the entire workflow end-to-end every time.
- **No commits without passing tests.** Do not create a git commit if any test or build step fails.

## Engineering Standards
- **Tests for every feature**: Add or update unit and/or UI tests whenever adding or changing functionality.
- **Prefer industry-standard libraries**: Use established, well-maintained libraries instead of reinventing standard functionality.
- **Meaningful comments**: Comment non-trivial logic and multi-line sections that work together toward a single goal.
- **Keep architecture docs current**: Update `ARCHITECTURE.md` whenever making or changing architectural or design decisions.
- **Preserve line endings for scripts**: Keep `*.sh` files with LF endings (executable) and `*.bat` files with CRLF endings (see `.gitattributes`).
