import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const result = spawnSync(
  npxCmd,
  ['expo', 'export', '--platform', 'web', '--output-dir', 'dist'],
  { cwd: rootDir, stdio: 'inherit', shell: process.platform === 'win32' }
);
process.exit(result.status ?? 1);
