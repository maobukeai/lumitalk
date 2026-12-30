import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';
import * as base64 from '../../src/infrastructure/base64';

const page = { assetKey: 'p0001', mimeType: 'image/jpeg', bytes: new Uint8Array([1, 2, 3]) };

function createNativeStore(write: () => Promise<void>) {
  const source = readFileSync(new URL('../../src/infrastructure/storage/comicAssetStore.ts', import.meta.url), 'utf8');
  const { outputText } = transpileModule(source, {
    compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 },
  });

  const fs = {
    File: class { uri = 'file:///fake/page.jpg'; write = write; },
    Directory: class { create() {} },
    Paths: { document: { uri: 'file:///fake' } },
  };

  // 业务代码内部使用 require('expo-file-system')。仅替换其外部依赖。
  const api = {} as typeof import('../../src/infrastructure/storage/comicAssetStore');
  runInNewContext(outputText, {
    exports: api,
    navigator: { product: 'ReactNative' },
    require(name: string) {
      if (name === 'expo-file-system') return fs;
      if (name === '../base64') return base64;
      if (name === '../../platform/desktopRuntime') return { isTauriDesktop: () => false };
      throw new Error('未声明的外部依赖 ' + name);
    },
  });
  return api;
}

it('原生漫画保存应等待异步写盘完成，再向调用方报告成功', async () => {
  let finishWrite!: () => void;
  const pendingWrite = new Promise<void>(resolve => { finishWrite = resolve; });
  const write = vi.fn(() => pendingWrite);
  const api = createNativeStore(write);
  const order: string[] = [];
  const saved = api.saveComicAssets('book', [page]).then(count => { order.push('返回成功'); return count; });
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(write).toHaveBeenCalledOnce();
  expect(await api.getComicAssetUrl('book', page.assetKey)).toBeNull();
  order.push('写盘完成');
  finishWrite();
  expect(await saved).toBe(1);
  expect(order).toEqual(['写盘完成', '返回成功']);
  expect(await api.getComicAssetUrl('book', page.assetKey)).toBe('file:///fake/page.jpg');
});

it('原生写入失败时报告错误，重试前不返回未写完的图片路径', async () => {
  const write = vi.fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error('空间不足'))
    .mockResolvedValueOnce(undefined);
  const api = createNativeStore(write);
  await expect(api.saveComicAssets('book', [page])).rejects.toThrow('空间不足');
  expect(await api.getComicAssetUrl('book', page.assetKey)).toBeNull();
  await expect(api.saveComicAssets('book', [page])).resolves.toBe(1);
  expect(await api.getComicAssetUrl('book', page.assetKey)).toBe('file:///fake/page.jpg');
});

it('恢复本机大图时将编码文本直接交给文件层，保留原顺序并等待整批完成', async () => {
  const write = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const api = createNativeStore(write);
  const pages = ['AA==', 'AQI=', 'AwQF'].map((base64, index) => ({
    assetKey: 'p' + index, mimeType: 'image/png', base64,
  }));
  await expect(api.saveComicAssets('book', pages)).resolves.toBe(3);
  expect(write.mock.calls).toEqual(pages.map(p => [p.base64, { encoding: 'base64' }]));
});
