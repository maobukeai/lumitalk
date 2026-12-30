import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const template = fileURLToPath(new URL('./offline-app-worker.js', import.meta.url));

/** Only the exported app and its bundled UI files are cached. No runtime responses. */
export function writeOfflineShell(dist) {
  const index = join(dist, 'index.html');
  const meta = '<meta name="qingyu-offline-app" content="1" />';
  const html = readFileSync(index, 'utf8');
  if (!html.includes(meta)) writeFileSync(index, html.replace('<head>', '<head>\n    ' + meta));
  const assets = ['/index.html', '/appearance.js', '/qingyu.svg', '/favicon.ico', '/apple-touch-icon.png'];
  function collect(dir) {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, item.name);
      if (item.isDirectory()) collect(file);
      else if (item.isFile() && /\.(js|css|svg|ico|png|woff2?|ttf)$/.test(item.name)) {
        assets.push('/' + relative(dist, file).split(sep).join('/'));
      }
    }
  }
  collect(join(dist, '_expo', 'static'));
  collect(join(dist, 'styles'));
  // Only packaged interface assets and the modules loaded by the local book reader.
  collect(join(dist, 'assets'));
  collect(join(dist, 'vendor', 'foliate-js'));
  assets.sort();
  const worker = readFileSync(template, 'utf8');
  const hash = createHash('sha256').update(worker);
  for (const name of assets) hash.update(name).update(readFileSync(join(dist, name)));
  const version = hash.digest('hex').slice(0, 16);
  writeFileSync(join(dist, 'qingyu-offline.js'),
    'const build = ' + JSON.stringify({ version, assets }) + ';\n' + worker);
}
