@echo off
setlocal enabledelayedexpansion

REM Navigate to repository root regardless of current working directory
pushd "%~dp0.."

echo ========================================
echo  CalorieCounter - Android Debug Build (Windows)
echo ========================================
echo.

echo [1/5] Checking code style and common mistakes (npm run lint)...
call npm run lint
if errorlevel 1 goto :fail

echo.
echo [2/5] Running unit tests (npm test)...
call npm test
if errorlevel 1 goto :fail

echo.
echo [3/5] Building web bundle (npm run build)...
call npm run build
if errorlevel 1 goto :fail

echo.
echo [4/5] Copying the web bundle into the Android project (npx cap sync android)...
call npx cap sync android
if errorlevel 1 goto :fail

echo.
echo [5/5] Building Android debug APK (gradlew.bat assembleDebug)...
pushd android
call gradlew.bat assembleDebug
set "GRADLE_EXIT=%ERRORLEVEL%"
popd
if not "%GRADLE_EXIT%"=="0" goto :fail

set "APK_REL=android\app\build\outputs\apk\debug\app-debug.apk"
if not exist "%APK_REL%" (
    echo.
    echo [ERROR] Expected APK was not found at: %APK_REL%
    goto :fail
)

for %%F in ("%APK_REL%") do set "APK_SIZE=%%~zF"

echo.
echo ========================================
echo  BUILD SUCCEEDED
echo ========================================
echo  APK:  %APK_REL% (%APK_SIZE% bytes)
echo.
echo  Stream install to connected Android device:
echo    PowerShell: ^& "$env:ANDROID_HOME\platform-tools\adb.exe" -d install -r %APK_REL%
echo    CMD:        "%%ANDROID_HOME%%\platform-tools\adb.exe" -d install -r %APK_REL%
echo    If adb is on PATH:
echo                adb -d install -r %APK_REL%
echo ========================================

popd
exit /b 0

:fail
echo.
echo ========================================
echo  BUILD FAILED (exit code %ERRORLEVEL%)
echo ========================================
popd
exit /b 1
