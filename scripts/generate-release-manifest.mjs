import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const OWNER = 'maobukeai';
const REPO = 'lumitalk';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (key === '--dir') args.dir = argv[++i];
    else if (key === '--tag') args.tag = argv[++i];
    else if (key === '--title') args.title = argv[++i];
    else if (key === '--notes-file') args.notesFile = argv[++i];
    else if (key === '--out') args.out = argv[++i];
    else if (key === '--published-at') args.publishedAt = argv[++i];
  }
  return args;
}

function guessContentType(name) {
  const lower = name.toLowerCase();
  if (lower.endsWith('.apk')) return 'application/vnd.android.package-archive';
  if (lower.endsWith('.aab')) return 'application/octet-stream';
  if (lower.endsWith('.exe')) return 'application/vnd.microsoft.portable-executable';
  if (lower.endsWith('.msi')) return 'application/x-msi';
  if (lower.endsWith('.txt')) return 'text/plain; charset=utf-8';
  if (lower.endsWith('.json')) return 'application/json; charset=utf-8';
  return 'application/octet-stream';
}

function sha256Hex(filePath) {
  const hash = createHash('sha256');
  hash.update(readFileSync(filePath));
  return hash.digest('hex');
}

const args = parseArgs(process.argv.slice(2));
if (!args.dir || !args.tag) {
  console.error(
    '用法: node scripts/generate-release-manifest.mjs --dir <releaseDir> --tag <vX.Y.Z> [--title <标题>] [--notes-file <notes.md>] [--out <latest.json>]'
  );
  process.exit(1);
}

const releaseDir = resolve(args.dir);
const tag = String(args.tag).trim();
const version = tag.replace(/^[vV]/, '');
const title = args.title ? String(args.title).trim() : `晴语 v${version}`;
const body = args.notesFile
  ? readFileSync(resolve(args.notesFile), 'utf8').trim()
  : '';
const publishedAt = args.publishedAt
  ? String(args.publishedAt).trim()
  : new Date().toISOString();

const entries = readdirSync(releaseDir)
  .filter((name) => name !== 'latest.json' && !name.endsWith('.part'))
  .filter((name) => {
    try {
      return statSync(join(releaseDir, name)).isFile();
    } catch {
      return false;
    }
  })
  .sort((a, b) => a.localeCompare(b));

const assets = entries.map((name) => {
  const fullPath = join(releaseDir, name);
  const size = statSync(fullPath).size;
  const digest = sha256Hex(fullPath);
  return {
    name,
    browser_download_url: `https://github.com/${OWNER}/${REPO}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`,
    size,
    content_type: guessContentType(name),
    digest: `sha256:${digest}`,
  };
});

const manifest = {
  tag_name: tag,
  name: title,
  body,
  published_at: publishedAt,
  html_url: `https://github.com/${OWNER}/${REPO}/releases/tag/${encodeURIComponent(tag)}`,
  draft: false,
  prerelease: version.includes('-'),
  assets,
};

const outPath = args.out ? resolve(args.out) : join(releaseDir, 'latest.json');
writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
console.log(`Generated ${outPath} with ${assets.length} assets for ${tag}`);
