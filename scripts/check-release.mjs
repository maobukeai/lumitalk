import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = name => readFileSync(resolve(root, name), 'utf8');
const json = name => JSON.parse(read(name));
const { version, slug } = json('app.json').expo;

export function checkRelease() {
  const lock = json('package-lock.json').packages;
  const manifests = [
    'package.json', 'package-lock.json', 'desktop/package.json',
    'desktop/package-lock.json', 'desktop/src-tauri/tauri.conf.json',
  ];
  for (const name of manifests) {
    const file = json(name);
    if (file.version !== version || (file.packages && file.packages[''].version !== version)) {
      throw new Error(name + ' 版本与 app.json 不一致，预期 ' + version);
    }
  }
  const cargo = read('desktop/src-tauri/Cargo.toml').split(/^\[/m).find(s => s.startsWith('package]'));
  if (cargo?.match(/^version\s*=\s*"([^"]+)"/m)?.[1] !== version) {
    throw new Error('Cargo.toml 版本与 app.json 不一致，预期 ' + version);
  }

  const generated = read('src/content/runtimeLicenses.ts');
  const licenses = JSON.parse(generated.slice(generated.indexOf('['), generated.lastIndexOf(']') + 1));
  const listed = new Set(licenses.flatMap(entry => entry.names));
  const missing = Object.keys(json('package.json').dependencies)
    .map(name => name + '@' + lock['node_modules/' + name]?.version)
    .filter(name => !listed.has(name));
  if (missing.length) {
    throw new Error('请按 RELEASE.md 更新第三方许可清单，缺少 ' + missing.join(', '));
  }
  console.log('清单版本和直接依赖许可核对通过 v' + version);
}

// Read the embedded Expo manifest, not an unrelated version literal from a dependency.
export function checkWebBundle(dir) {
  const js = resolve(dir, '_expo/static/js/web');
  const entries = readdirSync(js).filter(name => /^entry(?:-.*)?\.js$/.test(name));
  if (entries.length !== 1) throw new Error('未找到唯一的 Web 入口文件');
  const code = readFileSync(resolve(js, entries[0]), 'utf8');
  const literal = code.match(/get manifest\(\)\s*\{\s*return\s*("(?:[^"\\]|\\.)*")/);
  const config = literal && JSON.parse(JSON.parse(literal[1]));
  if (config?.slug !== slug || config?.version !== version) {
    throw new Error('Web 内嵌 Expo 清单不匹配，预期 ' + slug + ' v' + version +
      '，实际版本 ' + (config?.version ?? '无法识别'));
  }
  console.log('Web 内嵌 Expo 清单核对通过 v' + version);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  checkRelease();
  if (process.argv[2]) checkWebBundle(process.argv[2]);
}
