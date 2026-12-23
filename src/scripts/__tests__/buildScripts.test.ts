import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = resolve(__dirname, '../../..');

describe('Android debug build scripts (build_debug_win / build_debug_linux)', () => {
  /** Commands only, without messages and comments */
  const commands = (script: string) =>
    script
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => !/^(echo|REM|#)/.test(line))
      .join('\n');

  it('registers build_debug_win and build_debug_linux in package.json', () => {
    const pkg = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };

    expect(pkg.scripts.build_debug_win).toContain('build_debug_win.bat');
    expect(pkg.scripts.build_debug_linux).toContain('build_debug_linux.sh');
  });

  it('configures scripts/build_debug_win.bat with lint, tests, a single web build, native sync, gradlew.bat, and adb install output', () => {
    const bat = readFileSync(resolve(repoRoot, 'scripts/build_debug_win.bat'), 'utf8');

    expect(commands(bat).match(/^call np[mx] .*/gm)).toEqual([
      'call npm run lint',
      'call npm test',
      'call npm run build',
      // Not `npm run cap:sync`, which would build the web bundle again
      'call npx cap sync android',
    ]);
    expect(bat).toContain('call gradlew.bat assembleDebug');
    expect(bat).toContain('app-debug.apk');
    expect(bat).toContain('-d install -r');
  });

  it('configures scripts/build_debug_linux.sh with LF endings, lint, tests, a single web build, native sync, ./gradlew, and adb install output', () => {
    const sh = readFileSync(resolve(repoRoot, 'scripts/build_debug_linux.sh'), 'utf8');

    // Shell scripts must use LF line endings so Linux bash executes them without $'\r' errors
    expect(sh).not.toContain('\r\n');
    expect(sh.startsWith('#!/usr/bin/env bash\n')).toBe(true);
    expect(commands(sh).match(/^np[mx] .*/gm)).toEqual([
      'npm run lint',
      'npm test',
      'npm run build',
      'npx cap sync android',
    ]);
    expect(sh).toContain('./gradlew assembleDebug');
    expect(sh).toContain('app-debug.apk');
    expect(sh).toContain('-d install -r');
  });

  it('configures .github/workflows/ci.yml with PR checks for tests/web build and Android APK artifact upload', () => {
    const ci = readFileSync(resolve(repoRoot, '.github/workflows/ci.yml'), 'utf8');

    expect(ci).toContain('pull_request:');
    expect(ci).toContain('branches: [main]');
    expect(ci).toContain('test-and-web-build:');
    expect(ci).toContain('android-build:');
    expect(ci).toContain('npm run lint');
    expect(ci).toContain('npm test');
    expect(ci).toContain('npm run build');
    expect(ci).toContain('npm run cap:sync');
    expect(ci).toContain('./gradlew assembleDebug :app:assembleDebugAndroidTest');
    expect(ci).toContain('actions/setup-java@v5');
    expect(ci).toContain('actions/upload-artifact@v6');
    expect(ci).toContain('android/app/build/outputs/apk/debug/app-debug.apk');
  });
});
