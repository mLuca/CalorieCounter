import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../../..');
const packageJson = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf-8')) as {
  version: string;
};

describe('single-source app versioning (package.json)', () => {
  it('injects the package.json version into the web bundle as __APP_VERSION__', () => {
    expect(packageJson.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(__APP_VERSION__).toBe(packageJson.version);
  });

  it('derives Android versionName/versionCode from package.json instead of hard-coded values', () => {
    const gradle = readFileSync(resolve(root, 'android/app/build.gradle'), 'utf-8');
    expect(gradle).toContain("file('../../package.json')");
    expect(gradle).toMatch(/versionName\s+appVersionName/);
    expect(gradle).toMatch(/versionCode\s+appVersionCode/);
    expect(gradle).not.toMatch(/versionName\s+"/);
    expect(gradle).not.toMatch(/versionCode\s+\d/);
  });
});
