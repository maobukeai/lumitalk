#!/usr/bin/env node
/**
 * 将网页/桌面端同一套 WeReadFoliateReader.web.tsx + foliate-js 引擎
 * 打包为单个完全离线的 HTML 字符串（供 Android/iOS 原生端 @expo/dom-webview 挂载）。
 * 零外部网络请求、零本地 HTTP 端口、100% UI 与排版引擎统一。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const entryPath = path.resolve(root, 'src/components/reader/webview/readerWebViewEntry.tsx');
const themeShimPath = path.resolve(root, 'src/components/reader/webview/readerWebViewThemeShim.ts');
const storageShimPath = path.resolve(root, 'src/components/reader/webview/readerWebViewStorageShim.ts');
const realUseAppTheme = path.resolve(root, 'src/components/useAppTheme.ts');
const realNativePrefs = path.resolve(root, 'src/infrastructure/storage/nativePrefsStorage.ts');
const outDir = path.resolve(root, 'node_modules/.cache/lumitalk-reader-webview');
const outFile = path.resolve(root, 'src/components/reader/generated/readerWebViewHtml.ts');

async function main() {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(outFile), { recursive: true });

  await build({
    root,
    configFile: false,
    logLevel: 'warn',
    plugins: [
      {
        name: 'stub-unused-foliate-format-loaders',
        resolveId(source, importer) {
          if (
            importer &&
            importer.replace(/\\/g, '/').includes('/public/vendor/foliate-js/') &&
            source.startsWith('./')
          ) {
            const candidate = path.resolve(path.dirname(importer), source);
            if (!fs.existsSync(candidate)) {
              return `\0foliate-stub:${source}`;
            }
          }
          return null;
        },
        load(id) {
          if (id.startsWith('\0foliate-stub:')) {
            return 'export default {}; export const EPUB = null; export const makeComicBook = null; export const makeFB2 = null; export const MOBI = null; export const makePDF = null; export const isMOBI = null; export const configure = () => {}; export const ZipReader = null; export const BlobReader = null; export const TextWriter = null; export const BlobWriter = null;';
          }
          return null;
        },
      },
    ],
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
    },
    resolve: {
      alias: [
        { find: realUseAppTheme, replacement: themeShimPath },
        { find: realNativePrefs, replacement: storageShimPath },
        { find: /^\.\.\/useAppTheme$/, replacement: themeShimPath },
        { find: /^\.\.\/\.\.\/infrastructure\/storage\/nativePrefsStorage$/, replacement: storageShimPath },
      ],
    },
    build: {
      outDir,
      emptyOutDir: true,
      minify: true,
      sourcemap: false,
      target: ['chrome100', 'safari15'],
      lib: {
        entry: entryPath,
        name: 'LumiTalkReaderBundle',
        formats: ['iife'],
        fileName: () => 'reader-bundle.js',
      },
    },
  });

  const jsPath = path.join(outDir, 'reader-bundle.js');
  const jsCode = fs.readFileSync(jsPath, 'utf8');
  // 防止 JS 字符串中出现字面 </script> 提前闭合 HTML 标签
  const safeJsCode = jsCode.replace(/<\/(script)/gi, '<\\/$1');

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover"/>
<style>
html,body,#root{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#F7F1E4;-webkit-tap-highlight-color:transparent;overscroll-behavior:none;}
*{box-sizing:border-box;}
</style>
</head>
<body>
<div id="root"></div>
<script>${safeJsCode}</script>
</body>
</html>`;

  const hash = createHash('sha256').update(html).digest('hex').slice(0, 12);
  const tsOutput = `// 自动生成文件：请勿手改。通过 node scripts/build-reader-webview.mjs 重新构建。\nexport const READER_WEBVIEW_HTML_HASH = ${JSON.stringify(hash)};\nexport const READER_WEBVIEW_HTML = ${JSON.stringify(html)};\n`;
  fs.writeFileSync(outFile, tsOutput, 'utf8');

  const kb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1);
  console.log(`Built reader WebView HTML (${kb} KB, hash=${hash}) -> ${path.relative(root, outFile)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
