#!/usr/bin/env node
// Regenerate from a clean Expo export with external source maps.
// Maps stay outside source control. Only package names, versions and licenses are shipped.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')).packages;
const dir = path.resolve(process.argv[2] || 'dist');
const packages = new Set(Object.keys(lock[''].dependencies).map(name => 'node_modules/' + name));
const maps = fs.readdirSync(dir, { recursive: true }).filter(file => file.endsWith('.map'));
for (const platform of ['android', 'ios', 'web']) {
  if (!maps.some(key => key.split(path.sep).includes(platform))) throw new Error('Missing Expo source maps for ' + platform);
}
function* sourcePaths(map) {
  if (Array.isArray(map.sources)) yield* map.sources;
  else if (Array.isArray(map.sections)) {
    for (const section of map.sections) yield* sourcePaths(section.map);
  } else throw new Error('Unsupported Metro source map');
}
for (const name of maps) {
  const map = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
  for (const uri of sourcePaths(map)) {
    const file = uri?.replaceAll('\\', '/') || '';
    const start = file.indexOf('node_modules/');
    if (start < 0) continue;
    const parts = file.slice(start).split('/');
    while (parts.length && !Object.hasOwn(lock, parts.join('/'))) parts.pop();
    if (!parts.length) throw new Error('Unknown dependency in ' + name);
    packages.add(parts.join('/'));
  }
}
const byLicense = new Map();
for (const modulePath of [...packages].sort()) {
  const name = modulePath.split('node_modules/').at(-1);
  const version = lock[modulePath].version;
  const dir = path.join(root, modulePath);
  const files = fs.readdirSync(dir).filter(n => /^(licen[sc]e|copying|notice)(\..*|-mit.*)?$/i.test(n))
    .map(n => path.join(dir, n)).filter(p => fs.statSync(p).isFile()).sort();
  if (!files.length) {
    // Monorepo packages that refer to their parent project's MIT license.
    if (name.startsWith('@react-native/')) files.push(path.join(root, 'node_modules/react-native/LICENSE'));
    if (name === 'expo-router') files.push(path.join(root, 'node_modules/expo/LICENSE'));
    // https://github.com/react/metro/blob/v0.88.2/LICENSE
    if (name === 'metro-runtime' && version === '0.88.2') files.push(path.join(root, 'assets/licenses/metro.txt'));
    // https://github.com/react-navigation/standard-navigation/blob/main/LICENSE
    if (name === 'standard-navigation' && version === '0.0.5') files.push(path.join(root, 'assets/licenses/standard-navigation.txt'));
  }
  if (!files.length) throw new Error('Include the upstream notice for ' + name);
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n').trim();
    if (!byLicense.has(text)) byLicense.set(text, []);
    byLicense.get(text).push(name + '@' + version);
  }
}
const vendored = [
  { name: 'foliate-js@vendored', file: path.join(root, 'public/vendor/foliate-js/LICENSE') },
  { name: 'Anime4K-CNN-x2-S@3.2', file: path.join(root, 'assets/licenses/anime4k.txt') },
];
for (const entry of vendored) {
  if (!fs.existsSync(entry.file)) throw new Error('Missing vendored license: ' + entry.file);
  const text = fs.readFileSync(entry.file, 'utf8').replace(/\r\n?/g, '\n').trim();
  if (!byLicense.has(text)) byLicense.set(text, []);
  byLicense.get(text).push(entry.name);
}
const values = Array.from(byLicense, ([text, names]) => ({ names: names.sort(), text }));
const content = '// Generated with scripts/runtime-licenses.mjs\nexport const runtimeLicenses = ' +
  JSON.stringify(values, null, 2) + ';\n';
fs.writeFileSync(path.join(root, 'src/content/runtimeLicenses.ts'), content);
console.log(`Collected ${packages.size} runtime packages in ${values.length} groups`);
