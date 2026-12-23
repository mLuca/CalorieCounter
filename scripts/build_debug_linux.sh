#!/usr/bin/env bash
set -euo pipefail

# Navigate to repository root regardless of current working directory
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"

on_error() {
  local exit_code=$?
  echo ""
  echo "========================================"
  echo " BUILD FAILED (exit code ${exit_code})"
  echo "========================================"
  exit "$exit_code"
}
trap on_error ERR

echo "========================================"
echo " CalorieCounter - Android Debug Build (Linux)"
echo "========================================"
echo ""

echo "[1/5] Checking code style and common mistakes (npm run lint)..."
npm run lint

echo ""
echo "[2/5] Running unit tests (npm test)..."
npm test

echo ""
echo "[3/5] Building web bundle (npm run build)..."
npm run build

echo ""
echo "[4/5] Copying the web bundle into the Android project (npx cap sync android)..."
npx cap sync android

echo ""
echo "[5/5] Building Android debug APK (./gradlew assembleDebug)..."
(
  cd android
  ./gradlew assembleDebug
)

APK_REL="android/app/build/outputs/apk/debug/app-debug.apk"
if [[ ! -f "$APK_REL" ]]; then
  echo ""
  echo "[ERROR] Expected APK was not found at: $APK_REL" >&2
  exit 1
fi

APK_SIZE="$(wc -c < "$APK_REL" | tr -d ' ')"

echo ""
echo "========================================"
echo " BUILD SUCCEEDED"
echo "========================================"
echo " APK:  ${APK_REL} (${APK_SIZE} bytes)"
echo ""
echo " Stream install to connected Android device:"
echo "   \"\$ANDROID_HOME/platform-tools/adb\" -d install -r ${APK_REL}"
echo "   If adb is on PATH:"
echo "   adb -d install -r ${APK_REL}"
echo "========================================"
