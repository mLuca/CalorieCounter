import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const MAIN = 'android/app/src/main';
const read = (path: string) => readFileSync(`${MAIN}/${path}`, 'utf8');
const parse = (path: string) =>
  new DOMParser().parseFromString(read(path), 'application/xml');
const attributes = (element: Element) =>
  Object.fromEntries([...element.attributes].map(({ name, value }) => [name, value]));

describe('Android backup rules', () => {
  it('are used by the app', () => {
    const application = parse('AndroidManifest.xml').querySelector('application')!;
    expect(attributes(application)).toMatchObject({
      'android:fullBackupContent': '@xml/backup_rules',
      'android:dataExtractionRules': '@xml/data_extraction_rules',
    });
  });

  it('need an encrypted cloud backup and leave out the keys for biometric login', () => {
    const plugin = read('java/de/caloriecounter/app/BiometricAuthPlugin.java');
    const file = `${/PREFS_NAME = "([^"]+)"/.exec(plugin)![1]}.xml`;
    const rules = parse('res/xml/data_extraction_rules.xml');
    const [cloud, transfer] = ['cloud-backup', 'device-transfer'].map(
      (name) => rules.querySelector(name)!,
    );
    expect(cloud.getAttribute('disableIfNoEncryptionCapabilities')).toBe('true');
    for (const section of [cloud, transfer]) {
      expect([...section.children].map(attributes)).toEqual([{ domain: 'sharedpref', path: file }]);
    }
  });

  it('copy nothing unprotected on older Android versions', () => {
    const newer = [...parse('res/xml-v28/backup_rules.xml').documentElement.children];
    expect(newer.length).toBeGreaterThan(0);
    for (const rule of newer) {
      expect(rule.tagName).toBe('include');
      expect(rule.hasAttribute('requireFlags')).toBe(true);
    }
    const oldest = [...parse('res/xml/backup_rules.xml').documentElement.children];
    expect(oldest.every((rule) => rule.tagName === 'exclude')).toBe(true);
    expect(oldest.map((rule) => rule.getAttribute('domain')).sort()).toEqual([
      'database',
      'external',
      'file',
      'root',
      'sharedpref',
    ]);
  });
});
