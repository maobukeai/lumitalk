import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { expo } from '../../app.json';
import { checkRelease, checkWebBundle } from '../../scripts/check-release.mjs';

describe('release metadata', () => {
  it('keeps platform versions and third-party notices aligned with the lockfiles', () => {
    expect(() => checkRelease()).not.toThrow();
  });

  it('detects stale embedded Expo metadata even when the right version occurs elsewhere', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lumitalk-manifest-'));
    const js = join(dir, '_expo/static/js/web');
    try {
      mkdirSync(js, { recursive: true });
      const write = (version: string) => {
        const manifest = JSON.stringify({ slug: expo.slug, version });
        writeFileSync(join(js, 'entry-example.js'),
          `({version:"${expo.version}",get manifest(){return${JSON.stringify(manifest)}}})`);
      };
      write('0.0.1');
      expect(() => checkWebBundle(dir)).toThrow(/0\.0\.1/);
      write(expo.version);
      expect(() => checkWebBundle(dir)).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});
