import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const fromHere = createRequire(import.meta.url);
const { unsignedRelease } = fromHere('../../scripts/with-unsigned-release.cjs');
const { rules, mapNativePaths } = fromHere('../../scripts/with-private-data.cjs');
const { expo } = fromHere('../../app.json');

describe('Android distribution safeguards', () => {
  const template = (signing: string) => `android {
    buildTypes {
      debug { signingConfig signingConfigs.debug }
      release {
        ${signing}
        minifyEnabled true
      }
    }
  }`;

  it('supplies an opaque square store icon and separate Android foreground masks', () => {
    const checkPng = (file: string, dimension: number, colorType: number) => {
      const header = readFileSync(file);
      expect(header.toString('ascii', 1, 4)).toBe('PNG');
      expect(header.readUInt32BE(16)).toBe(dimension);
      expect(header.readUInt32BE(20)).toBe(dimension);
      expect(header[25]).toBe(colorType);
    };
    checkPng(expo.icon, 1024, 2);
    checkPng(expo.android.adaptiveIcon.foregroundImage, 1024, 6);
    checkPng(expo.android.adaptiveIcon.monochromeImage, 432, 6);
    checkPng(expo.web.favicon, 96, 6);
  });

  it('detaches only the template release key and preserves release settings', () => {
    const unsigned = template('signingConfig null');
    expect(unsignedRelease(template('signingConfig signingConfigs.debug'))).toBe(unsigned);
    expect(unsignedRelease(unsigned)).toBe(unsigned);
    const own = template('signingConfig signingConfigs.production');
    expect(unsignedRelease(own)).toBe(own);
  });

  it('refuses an unknown template, nested block or alternate debug syntax', () => {
    expect(() => unsignedRelease('buildTypes { debug {} }')).toThrow();
    expect(() => unsignedRelease(template('if (other) { foo() } signingConfig signingConfigs.debug'))).toThrow();
    expect(() => unsignedRelease(template('signingConfig = signingConfigs.debug'))).toThrow();
  });

  it('normalizes compiler paths without touching signing or duplicating flags on prebuild', () => {
    const original = template('signingConfig signingConfigs.debug')
      .replace('buildTypes {', 'defaultConfig { applicationId "com.lumitalk.app" }\n    buildTypes {');
    const mapped = mapNativePaths(original);
    expect(mapNativePaths(mapped)).toBe(mapped);
    expect(mapped).toContain('-ffile-prefix-map=$cachePath=gradle');
    expect(mapped).toContain('-ffile-prefix-map=$checkoutPath=.');
    expect(mapped).toContain('applicationId "com.lumitalk.app"');
    expect(unsignedRelease(mapped)).toBe(mapNativePaths(unsignedRelease(original)));
    expect(() => mapNativePaths('android {}')).toThrow();
  });

  it('keeps system transfers and cloud backups away from recordings, credentials and books', () => {
    expect(expo.android.allowBackup).toBe(false);
    expect(expo.plugins).toContain('./scripts/with-private-data.cjs');
    expect(expo.plugins).toContain('./scripts/with-unsigned-release.cjs');
    for (const mode of ['device-transfer', 'cloud-backup']) {
      const block = rules.split('<' + mode + '>')[1]?.split('</' + mode + '>')[0];
      for (const domain of ['root', 'file', 'database', 'sharedpref', 'external', 'device_root',
        'device_file', 'device_database', 'device_sharedpref']) {
        expect(block).toContain(`<exclude domain="${domain}" path="."/>`);
      }
    }
    expect(expo.android.blockedPermissions).toEqual(expect.arrayContaining([
      'android.permission.READ_EXTERNAL_STORAGE', 'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.SYSTEM_ALERT_WINDOW', 'android.permission.USE_BIOMETRIC',
      'android.permission.USE_FINGERPRINT',
    ]));
  });
});
