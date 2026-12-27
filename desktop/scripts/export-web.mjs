import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeOfflineShell } from '../../scripts/offline-app-shell.mjs';
import { checkRelease, checkWebBundle } from '../../scripts/check-release.mjs';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
checkRelease();
const cli = createRequire(import.meta.url).resolve('expo/bin/cli');
const cache = mkdtempSync(resolve(tmpdir(), 'lumitalk-export-'));
try {
  const env = { ...process.env, TMPDIR: cache, TEMP: cache, TMP: cache, EXPO_NO_DOTENV: '1', EXPO_NO_TELEMETRY: '1' };
  for (const key of Object.keys(env)) {
    if (/^EXPO_PUBLIC_/i.test(key)) delete env[key];
  }
  const result = spawnSync(process.execPath, [
    cli, 'export', '--platform', 'web', '--output-dir', 'dist', '--max-workers', '4',
  ], { cwd: rootDir, stdio: 'inherit', env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('Expo Web 导出失败');
  writeOfflineShell(resolve(rootDir, 'dist'));
  checkWebBundle(resolve(rootDir, 'dist'));
} finally {
  rmSync(cache, { recursive: true, maxRetries: 3 });
}
