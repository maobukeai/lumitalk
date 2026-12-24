import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

// This package has its own lockfile so mobile-only installs can skip Tauri.
const read = name => JSON.parse(readFileSync(name, 'utf8'));
const cli = 'node_modules/@tauri-apps/cli';
const locked = read('package-lock.json').packages[cli].version;
if (!existsSync(cli + '/tauri.js') || read(cli + '/package.json').version !== locked) {
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error('请在根目录运行 npm run desktop:setup');
  const install = spawnSync(process.execPath, [
    npm, 'ci', '--include=dev', '--no-fund', '--no-audit', '--prefer-offline',
  ], { stdio: 'inherit' });
  if (install.error) throw install.error;
  if (install.status !== 0) process.exit(install.status ?? 1);
}
