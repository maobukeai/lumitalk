#!/usr/bin/env node
// 只读检查。默认拦截未受 Git 管理的构建输入，--clean 另检查相对 HEAD 的改动。
// CI 在干净检出中执行 npm run reader:build-webview，再用 --reader 核对嵌入内容。
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const reader = 'src/components/reader/generated/readerWebViewHtml.ts';
const sources = [
  '.github/workflows', '.gitattributes', '.gitignore', '.gitmodules',
  'app', 'assets', 'desktop', 'modules', 'public', 'scripts', 'src', 'tests', 'tools',
  'app.json', 'package.json', 'package-lock.json', 'tsconfig.json',
  ':(top,glob)*.config.*', 'PRIVACY.md', 'RELEASE.md', 'STORE_LISTING.md',
];
const required = [
  reader, 'scripts/build-reader-webview.mjs', 'scripts/check-release.mjs',
  'desktop/package-lock.json', 'desktop/src-tauri/Cargo.lock', 'package-lock.json',
];

function git(...args) {
  return execFileSync('git', args, {
    cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  });
}

function paths(...args) {
  return git(...args).split('\0').filter(Boolean);
}

function report(title, names) {
  if (!names.length) return;
  process.exitCode = 1;
  console.error(`${title}（${names.length}）`);
  for (const name of names.slice(0, 20)) console.error('  ' + JSON.stringify(name));
  if (names.length > 20) console.error('  …');
}

const flags = new Set(process.argv.slice(2));
for (const flag of flags) {
  if (!['--clean', '--reader'].includes(flag)) throw new Error('未知检查选项 ' + flag);
}

if (flags.has('--reader')) {
  // Normalize text-file line endings only. Preserve HTML, escaped JS and its
  // embedded hash byte-for-byte so that stale generated code fails the check.
  const normalize = text => text.replace(/\r\n/g, '\n');
  const expected = normalize(git('show', 'HEAD:' + reader));
  const actual = normalize(readFileSync(resolve(root, reader), 'utf8'));
  if (actual !== expected) {
    throw new Error('阅读器与 HEAD 不同步。请运行 npm run reader:build-webview 并一并提交生成文件。');
  }
  console.log('嵌入阅读器与 HEAD 一致。');
}

if (!flags.has('--reader') || flags.has('--clean')) {
  const untracked = paths('ls-files', '--others', '--exclude-standard', '-z', '--', ...sources);
  const tracked = new Set(paths('ls-files', '--cached', '-z', '--', ...required));
  report('以下构建输入尚未纳入 Git，请逐项核对', untracked);
  report('必要文件未纳入 Git', required.filter(name => !tracked.has(name) && !untracked.includes(name)));
  if (flags.has('--clean')) {
    const changes = paths('diff', '--name-only', '--ignore-cr-at-eol', '-z', 'HEAD', '--', ...sources);
    report('构建输入与 HEAD 不一致', changes);
  }
  if (!process.exitCode) console.log('发布源码检查通过。');
}
