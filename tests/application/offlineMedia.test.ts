import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { BOOK_SOURCE_PROTOCOLS } from '../../src/domain/types';
import { isComicProtocol } from '../../src/domain/storeCurator';
import { CURATED_VIDEO_SOURCE_PRESETS } from '../../src/content/curatedBookSources';
import { getVideoSourceAccess } from '../../src/application/videoSourceAccess';
import { planHls, publicMediaUrl } from '../../src/infrastructure/offline/hls';
import { formatBytes, partKey, rowFraction, workKey, type MediaStatus } from '../../src/infrastructure/offline/model';
import { MediaTransfer, type FetchMedia } from '../../src/infrastructure/offline/net';
import { comicSession, offlinePages, openSavedVideo, videoSession } from '../../src/infrastructure/offline/playback';
import { MediaDownloads, type MediaRequest } from '../../src/infrastructure/offline/queue';
import {
  allComicChapters, comicRequest, comicVolumeRequests, episodeRequest, type ComicTarget, type VideoTarget,
} from '../../src/infrastructure/offline/requests';
import { assertPath, browserMediaDisk, type MediaDisk } from '../../src/infrastructure/offline/storage';

const signal = () => new AbortController().signal;
const origin = 'https://media.example.org/';
const book: ComicTarget = {
  source: { id: 'comic-source', catalogUrl: origin, name: '漫画源', mediaKind: 'comic' },
  book: { id: 'comic', title: '看山', code: '', path: '', dimension: 'sunshine', author: '晴语',
    format: 'comic', categoryId: '', chapterCount: 3, sizeBytes: 0 },
  protocol: 'mangadex_v5',
};
const chapter = { id: 'ch1', title: '第一话', index: 0, scanlationCredit: '本话信息' };
const mp4 = (length = 48) => {
  const bytes = new Uint8Array(length);
  bytes.set([0, 0, 0, 20, ...new TextEncoder().encode('ftypisom'), 0, 0, 0, 0, 105, 115, 111, 109]);
  bytes.set([0, 0, 0, 8, 109, 111, 111, 118], 20);
  new DataView(bytes.buffer).setUint32(28, length - 28);
  bytes.set([109, 100, 97, 116], 32);
  return bytes;
};
const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRz8AAAAASUVORK5CYII=', 'base64'));
const segment = new Uint8Array(188 * 3);
for (const index of [0, 188, 376]) segment.set([0x47, 64, 0, 16], index);
const manifest = '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nseg.ts\n#EXT-X-ENDLIST\n';
function video(path = 'movie.mp4', extraLine = ''): VideoTarget {
  const line = { id: 'HD' + extraLine, label: '高清', episodes: [
    { id: 'a', title: '第一集', contentType: path.endsWith('m3u8') ? 'hls' as const : 'progressive' as const, url: origin + path },
    { id: 'b', title: '第二集', contentType: 'progressive' as const, url: origin + 'other.mp4' },
  ] };
  return { sourceId: 'source-video', sourceName: '影视源', line, video: {
    id: 'film', rating: 'general', title: '山色', lines: [line], category: null, year: null, updatedAt: null,
    description: null, posterUrl: null, remarks: null,
  } };
}
const reply = (data: Uint8Array | string, init?: ResponseInit) => new Response(
  typeof data === 'string' ? data : data.slice().buffer, init,
);
const direct: FetchMedia = async () => reply(mp4());
let dbIndex = 0;
function setup(makeDisk?: (disk: MediaDisk) => MediaDisk, concurrency = 2) {
  const original = browserMediaDisk('offline-test-' + (++dbIndex));
  const disk = makeDisk?.(original) ?? original;
  const queue = new MediaDownloads(() => disk, concurrency);
  return { disk, queue, original };
}
async function status(queue: MediaDownloads, request: MediaRequest, state: MediaStatus = 'saved') {
  const get = () => queue.snapshot().rows.get(partKey(request.part));
  await vi.waitFor(() => {
    const row = get();
    expect(row?.status, row?.message).toBe(state);
  }, { interval: 5, timeout: 2000 });
  return get()!;
}

describe('shared download path across source adapters', () => {
  it('routes every registered comic protocol through the same ordered page writer', async () => {
    const { queue, disk } = setup();
    const protocols = BOOK_SOURCE_PROTOCOLS.filter(isComicProtocol);
    const requests = protocols.map(protocol => comicRequest({
      ...book, protocol, source: { ...book.source, id: 'src-' + protocol },
    }, chapter, 0, {
      proxy: null,
      resolve: async input => {
        expect(input.protocol).toBe(protocol);
        expect(input.dataSaver).toBe(false);
        return [{ index: 0, src: origin + 'page.png' }];
      },
      fetchMedia: async () => reply(png),
    }));
    expect(await queue.enqueue(requests)).toBe(protocols.length);
    await Promise.all(requests.map(req => status(queue, req)));
    expect((await disk.list()).map(s => s.protocol).sort()).toEqual([...protocols].sort());
  });

  it('keeps identically numbered episodes distinct across all playable video presets with simulated media', async () => {
    const { queue, disk } = setup();
    const sources = CURATED_VIDEO_SOURCE_PRESETS.filter(s => getVideoSourceAccess(s).canBrowse);
    const requests = sources.map(source => {
      const playlist = getVideoSourceAccess(source).protocol === 'm3u_iptv';
      const target = video(playlist ? 'vod.m3u8' : 'show.mp4');
      target.video.isLive = playlist;
      return episodeRequest({ ...target, sourceId: source.id, sourceName: source.name }, 0, {
        proxy: null, fetchMedia: async url => reply(url.endsWith('.m3u8') ? manifest : url.endsWith('.ts') ? segment : mp4()),
      });
    });
    expect(await queue.enqueue(requests)).toBe(sources.length);
    await Promise.all(requests.map(req => status(queue, req)));
    expect((await disk.list()).map(s => s.sourceId).sort()).toEqual(sources.map(s => s.id).sort());
  });
});

describe('offline comics', () => {
  it('resolves chapter pagination exactly once per offset, retaining distinct chapters and original order', async () => {
    const next = vi.fn(async () => ({
      chapters: [{ ...chapter, id: 'translated', chapterNumber: '1' },
        { ...chapter, id: 'ch2', chapterNumber: '2' }],
      isOnlineStream: true, totalCount: 2,
    }));
    const first = {
      chapters: [{ ...chapter, chapterNumber: '1' }], hasMoreChapters: true, nextOffset: 2,
      isOnlineStream: true, totalCount: 2,
    };
    const items = await allComicChapters(book, first, signal(), next);
    expect(items.map(c => c.id)).toEqual(['ch1', 'ch2']);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ offset: 2, limit: 60 }));
    await expect(allComicChapters(book, first, signal(), async () => first)).rejects.toThrow('后续目录');
  });

  it('stores all the actual images from custom comic volume manifests without networking for embedded images', async () => {
    const fetchMedia = vi.fn(direct);
    const volume = {
      kind: 'lumitalk_comic_volume_v1',
      chapters: ['第一话', '第二话'].map(chapterTitle => ({ chapterTitle, pages: [
        { index: 0, src: 'data:image/png;base64,' + Buffer.from(png).toString('base64') },
      ] })),
    };
    const requests = await comicVolumeRequests({ ...book, protocol: 'lumitalk_v1' },
      new TextEncoder().encode(JSON.stringify(volume)), { fetchMedia, proxy: null });
    const { queue, disk } = setup();
    expect(await queue.enqueue(requests)).toBe(2);
    for (const request of requests) await status(queue, request);
    const saved = await disk.list();
    expect(saved.map(p => p.partTitle).sort()).toEqual(['第一话', '第二话'].sort());
    expect(saved.every(p => p.bytes === png.length)).toBe(true);
    expect(JSON.stringify(saved)).not.toContain('data:image');
    expect(fetchMedia).not.toHaveBeenCalled();
  });

  it('uses existing fallback page URLs, proxy referers and per-page dimensions, then reads with no source', async () => {
    const { queue, disk } = setup();
    const calls: [string, Headers][] = [];
    const request = comicRequest(book, chapter, 8, {
      resolve: async () => [
        { index: 0, src: origin + 'failed', fallbackSrc: 'https://mhpic.yqmh.com/1.png', width: 384, height: 712 },
        { index: 1, src: origin + '2.png' },
      ],
      fetchMedia: async (url, init) => {
        calls.push([url, new Headers(init.headers)]);
        return url.includes('failed') ? reply('<html/>', { status: 403 }) : reply(png);
      },
      proxy: 'http://localhost:8081',
    });
    expect(await queue.enqueue([request, request])).toBe(1);
    const saved = (await status(queue, request)).saved!;
    expect(calls).toHaveLength(3);
    expect(calls.every(([url]) => url.startsWith('http://localhost:8081/__dev_opds_proxy?url='))).toBe(true);
    expect(calls.some(([, headers]) => headers.get('X-Proxy-Referer') === 'https://www.kanman.com/')).toBe(true);
    expect(saved.files.map(f => f.name)).toEqual(['p0.png', 'p1.png']);
    expect(saved.bytes).toBe(2 * png.length);
    expect(JSON.stringify(saved)).not.toContain('https://');
    const restarted = new MediaDownloads(() => disk);
    await restarted.load();
    const entry = (await status(restarted, request)).saved!;
    const session = comicSession([entry]);
    expect(session.initialChapterPreview.chapters[0]).toMatchObject({ id: 'ch1', index: 8, pagesCount: 2, scanlationCredit: '本话信息' });
    const page = offlinePages(entry)[0]!;
    expect(page.src).toBeUndefined();
    expect(page.width).toBe(384);
    const local = await disk.open(saved.id, page.offlineFile!.file);
    expect(new Uint8Array(await (await fetch(local.url)).arrayBuffer())).toEqual(png);
    local.release();
    await expect(fetch(local.url)).rejects.toThrow();
    await restarted.remove(partKey(request.part));
    expect(await disk.list()).toEqual([]);
    await expect(disk.open(saved.id, entry.files[0]!)).rejects.toThrow('不完整');
  });

  it('discards incomplete pages and refreshes chapter resolution when retried', async () => {
    const { disk, queue } = setup();
    let attempts = 0;
    const req = comicRequest(book, chapter, 0, {
      proxy: null, resolve: async ({ forceRefresh }) => {
        attempts++;
        expect(forceRefresh).toBe(attempts > 1);
        return [{ index: 0, src: origin + '1.png' }, { index: 1, src: origin + '2.png' }];
      },
      fetchMedia: async url => attempts === 1 && url.endsWith('2.png') ? reply('blocked by source') : reply(png),
    });
    await queue.enqueue([req]);
    const failed = await status(queue, req, 'error');
    expect(failed.message).toContain('第 2 页未保存');
    expect(await disk.list()).toHaveLength(0);
    queue.resume(partKey(req.part));
    await status(queue, req);
    expect(attempts).toBe(2);
    expect(await disk.list()).toHaveLength(1);
  });
});

describe('offline video', () => {
  it('keeps the chosen rendition across restarts without replacing an existing download when preferences change', async () => {
    const { queue, disk } = setup();
    const target = video('master.m3u8');
    const master = [
      '#EXTM3U',
      '#EXT-X-STREAM-INF:BANDWIDTH=1700000,CODECS="avc1.4d401f",RESOLUTION=1280x720', 'small.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=8000000,CODECS="mp4a.40.2,hvc1.1.6.L153.B0",RESOLUTION=3840x2160', 'large.m3u8',
    ].join('\n');
    const fetchMedia = vi.fn(async (url: string) => reply(
      url.endsWith('master.m3u8') ? master : url.endsWith('m3u8') ? manifest : segment,
    ));
    const options = { fetchMedia, supports: async () => true, proxy: null };
    const small = episodeRequest(target, 0, { ...options, quality: '720' });
    const best = episodeRequest(target, 0, { ...options, quality: 'best' });
    await queue.enqueue([small]);
    const saved = (await status(queue, small)).saved!;
    expect(saved.videoQuality).toMatchObject({ width: 1280, height: 720, codec: 'AVC' });
    expect(fetchMedia.mock.calls.map(call => call[0])).toEqual([origin + 'master.m3u8', origin + 'small.m3u8', origin + 'seg.ts']);
    const reopened = new MediaDownloads(() => disk);
    expect(await reopened.enqueue([best])).toBe(0);
    expect(reopened.localParts(small.part)[0]?.videoQuality).toEqual(saved.videoQuality);
    expect(JSON.stringify(await disk.list())).not.toContain(origin);
    await reopened.remove(partKey(saved));
    expect(await reopened.enqueue([best])).toBe(1);
    expect((await status(reopened, best)).saved?.videoQuality).toMatchObject({ width: 3840, height: 2160, codec: 'HEVC' });
  });

  it('selects a compatible variant and default audio, localizes MAP and consecutive byte ranges', async () => {
    const available: Record<string, string> = {
      'root.m3u8': [
        '#EXTM3U',
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="stereo",NAME="A",DEFAULT=NO,URI="audio/other.m3u8"',
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="stereo",NAME="B",DEFAULT=YES,URI="audio/default.m3u8"',
        '#EXT-X-STREAM-INF:BANDWIDTH=109000,CODECS="av01.0.01M.08",RESOLUTION=3840x2160',
        'other.m3u8',
        '#EXT-X-STREAM-INF:BANDWIDTH=70000,RESOLUTION=640x360',
        'low.m3u8',
        '#EXT-X-STREAM-INF:BANDWIDTH=98000,CODECS="avc1.640029,mp4a.40.2",RESOLUTION=1920x1080,AUDIO="stereo"',
        'v/hi.m3u8',
      ].join('\n'),
      'v/hi.m3u8': [
        '#EXTM3U', '#EXT-X-TARGETDURATION:6', '#EXT-X-MAP:URI="main.mp4",BYTERANGE="800@0"',
        '#EXTINF:5,sensitive title', '#EXT-X-BYTERANGE:1000@800', 'main.mp4', '#EXT-X-DISCONTINUITY',
        '#EXTINF:2,', '#EXT-X-BYTERANGE:300', 'main.mp4', '#EXT-X-ENDLIST',
      ].join('\n'),
      'audio/default.m3u8': manifest.replace('seg.ts', '//audio.example.org/1.aac'),
    };
    const plan = await planHls(origin + 'root.m3u8', async url => ({ url, text: available[url.slice(origin.length)]! }));
    expect(plan.playlists.map(p => p.name)).toEqual(['track0.m3u8', 'track1.m3u8', 'index.m3u8']);
    expect(plan.segments.map(s => s.range)).toEqual([
      { start: 0, length: 800 }, { start: 800, length: 1000 }, { start: 1800, length: 300 }, undefined,
    ]);
    expect(plan.segments[2]?.url).toBe(origin + 'v/main.mp4');
    expect(plan.segments[3]?.url).toBe('https://audio.example.org/1.aac');
    expect(plan.playlists[0]?.text).toContain('#EXT-X-MAP:URI="s0.mp4"');
    expect(plan.playlists[0]?.text).toContain('#EXT-X-DISCONTINUITY');
    expect(plan.playlists[2]?.text).toContain('URI="track1.m3u8"');
    expect(JSON.stringify(plan.playlists)).not.toMatch(/https?:|BYTERANGE|sensitive/);
  });

  it.each([
    ['直播', manifest.replace('#EXT-X-ENDLIST', '')],
    ['加密', manifest.replace('#EXTINF', '#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXTINF')],
    ['加密', '#EXTM3U\n#EXT-X-SESSION-KEY:METHOD=SAMPLE-AES,URI="key"\n#EXT-X-STREAM-INF:BANDWIDTH=10\ntrack.m3u8'],
    ['无效', manifest.replace('seg.ts', 'http://127.0.0.1/private')],
    ['不完整', manifest.replace('seg.ts', '#EXT-X-GAP\nseg.ts')],
    ['不完整', manifest.replace('seg.ts', '')],
    ['不完整', manifest.replace('seg.ts', '#EXT-X-BYTERANGE:100\nfile.ts')],
    ['不完整', '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\nindex.m3u8'],
  ])('rejects %s playlists without fetching media or keys', async (message, text) => {
    const fetchMedia = vi.fn(async () => reply(text));
    const req = episodeRequest(video('index.m3u8'), 0, { fetchMedia, proxy: null });
    const { disk, queue } = setup();
    await queue.enqueue([req]);
    const failed = await status(queue, req, 'error');
    expect(failed.message).toContain(message);
    expect(fetchMedia).toHaveBeenCalledTimes(1);
    expect(await disk.list()).toHaveLength(0);
  });

  it('saves finite playlists even under a channel labelled live and releases all local URLs on exit', async () => {
    const target = video('index.m3u8');
    target.video.isLive = true;
    const fetchMedia = vi.fn(async (url: string) => url.endsWith('m3u8') ? reply(manifest) : reply(segment));
    const req = episodeRequest(target, 0, { fetchMedia, proxy: null });
    const { disk, queue } = setup();
    await queue.enqueue([req]);
    const saved = (await status(queue, req)).saved!;
    expect(saved.format).toBe('hls');
    expect(saved.playlists?.[0]?.text).toContain('s0.ts');
    const local = await openSavedVideo(saved, signal(), disk);
    const text = await (await fetch(local.url)).text();
    expect(text).not.toContain('https://');
    const partUrl = text.split('\n').find(line => line.startsWith('blob:'))!;
    expect(new Uint8Array(await (await fetch(partUrl)).arrayBuffer())).toEqual(segment);
    expect(fetchMedia).toHaveBeenCalledTimes(2);
    local.release();
    await expect(fetch(partUrl)).rejects.toThrow();
    await expect(fetch(local.url)).rejects.toThrow();
    expect(videoSession([saved]).lines[0]?.episodes[0]?.url).toBe('');
  });

  it('streams ranged MP4 in order, preserving original episode positions and distinct sources and lines', async () => {
    const block = 4 * 1024 * 1024;
    const data = mp4(block + 300);
    data[block] = 240;
    const ranges: string[] = [];
    const fetchMedia: FetchMedia = async (_, init) => {
      const range = new Headers(init.headers).get('Range')!;
      ranges.push(range);
      const start = Number(range.split('=')[1]!.split('-')[0]);
      const end = Math.min(start + block, data.length);
      return reply(data.slice(start, end), {
        status: 206, headers: { 'Content-Range': 'bytes ' + start + '-' + (end - 1) + '/' + data.length, ETag: 'same' },
      });
    };
    const req = episodeRequest(video(), 1, { fetchMedia, proxy: null });
    const other = episodeRequest(video('movie.mp4', '2'), 1, { fetchMedia: direct, proxy: null });
    const third = episodeRequest({ ...video(), sourceId: 'another' }, 1, { fetchMedia: direct, proxy: null });
    const { queue, disk } = setup();
    expect(await queue.enqueue([req, req, other, third])).toBe(3);
    const saved = (await status(queue, req)).saved!;
    const second = (await status(queue, other)).saved!;
    const alternate = (await status(queue, third)).saved!;
    expect(ranges).toEqual(['bytes=0-4194303', 'bytes=4194304-8388607']);
    expect(saved.bytes).toBe(data.length);
    expect(saved.index).toBe(1);
    expect(workKey(saved)).toBe(workKey(second));
    expect(workKey(saved)).not.toBe(workKey(alternate));
    expect(videoSession([saved, second]).lines).toHaveLength(2);
    expect(await queue.enqueue([req])).toBe(0);
    const local = await openSavedVideo(saved, signal(), disk);
    const bytes = new Uint8Array(await (await fetch(local.url)).arrayBuffer());
    expect(bytes.length).toBe(data.length);
    expect(bytes[block]).toBe(240);
    local.release();
    await queue.remove(partKey(saved));
    expect(await disk.list()).toHaveLength(2);
    await queue.clear();
    expect(await disk.list()).toEqual([]);
  });

  it('resolves web and desktop proxy playlists relative to redirected CDN paths', async () => {
    for (const proxy of ['http://localhost:8081', 'http://qingyu-proxy.localhost']) {
      const asset = 'https://cdn.example.org/redirected/seg.ts';
      const part = (proxy.includes('qingyu') ? proxy : '') + '/__dev_opds_proxy?url=' + encodeURIComponent(asset);
      const transfer = new MediaTransfer(signal(), async link => {
        expect(link).toContain('&rewrite=hls');
        return reply(manifest.replace('seg.ts', part));
      }, proxy);
      const plan = await planHls(origin + 'test.m3u8', url => transfer.playlist(url));
      expect(plan.segments[0]?.url).toBe(asset);
      expect(plan.playlists[0]?.text).not.toContain('proxy');
    }
  });

  it('rejects truncated containers without a Content-Length and empty video segments', async () => {
    const real = mp4();
    const cut = new MediaTransfer(signal(), async () => reply(real.subarray(0, 39)), null);
    await expect(cut.progressive(origin, vi.fn())).rejects.toThrow('不完整');
    const req = episodeRequest(video('index.m3u8'), 0, {
      fetchMedia: async url => reply(url.endsWith('m3u8') ? manifest : new Uint8Array(188 * 2)), proxy: null,
    });
    const { queue, disk } = setup();
    await queue.enqueue([req]);
    expect((await status(queue, req, 'error')).message).toContain('有效的视频分段');
    expect(await disk.list()).toHaveLength(0);
  });

  it('streams a full response when a browser cannot read the first Content-Range', async () => {
    const requests: Array<string | null> = [];
    const transfer = new MediaTransfer(signal(), async (_, init) => {
      requests.push(new Headers(init.headers).get('range'));
      return requests.length === 1 ? reply(mp4(), { status: 206 }) : reply(mp4());
    }, null);
    const write = vi.fn();
    expect(await transfer.progressive(origin, write)).toBe(mp4().length);
    expect(write).toHaveBeenCalledTimes(1);
    expect(requests).toEqual(['bytes=0-4194303', null]);
  });

  it('handles ignored Range in small assets and fails on truncated or inconsistent HTTP bodies', async () => {
    const transfer = (response: Response) => new MediaTransfer(signal(), async () => response, null);
    expect((await transfer(reply(mp4())).bytes(origin, { range: { start: 4, length: 4 } })).bytes)
      .toEqual(new TextEncoder().encode('ftyp'));
    await expect(transfer(reply(mp4(), { headers: { 'Content-Length': '900' } })).bytes(origin)).rejects.toThrow('不完整');
    await expect(transfer(reply(mp4(), { status: 206, headers: { 'Content-Range': 'bytes 5-36/80' } }))
      .progressive(origin, vi.fn())).rejects.toThrow('不完整');
    await expect(transfer(reply('not a video file')).progressive(origin, vi.fn())).rejects.toThrow('可播放');
    await expect(transfer(reply(mp4(), { headers: { 'Content-Type': 'text/html' } }))
      .progressive(origin, vi.fn())).rejects.toThrow('提示页');
  });
});

describe('download queue and local storage', () => {
  it('pauses, admits the next item, resumes and finishes only after writing the last bytes', async () => {
    const { queue, disk } = setup(undefined, 1);
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const first = episodeRequest(video(), 0, { fetchMedia: async () => { await pending; return reply(mp4()); }, proxy: null });
    const next = episodeRequest(video(), 1, { fetchMedia: direct, proxy: null });
    await queue.enqueue([first, next]);
    const key = partKey(first.part);
    expect(queue.snapshot().rows.get(partKey(next.part))?.status).toBe('waiting');
    queue.pause(key);
    release();
    await status(queue, next);
    expect((await disk.list()).map(p => p.partId)).toEqual(['b']);
    expect((await status(queue, first, 'paused')).received).toBe(0);
    queue.resume(key);
    expect(rowFraction(await status(queue, first))).toBe(1);
    expect(await disk.list()).toHaveLength(2);
  });

  it('aborts a pending network request and clears paused jobs without resurrecting anything', async () => {
    const { queue, disk } = setup(undefined, 1);
    const abort = vi.fn();
    const fetchMedia: FetchMedia = vi.fn(async (_, init) => new Promise<Response>((_, reject) => {
      init.signal!.addEventListener('abort', () => { abort(); reject(new Error('cancelled')); });
    }));
    const first = episodeRequest(video(), 0, { fetchMedia, proxy: null });
    const next = episodeRequest(video(), 1, { fetchMedia, proxy: null });
    await queue.enqueue([first, next]);
    queue.pause(partKey(next.part));
    await vi.waitFor(() => expect(fetchMedia).toHaveBeenCalledOnce(), { interval: 5 });
    await queue.remove(partKey(first.part));
    expect(abort).toHaveBeenCalledOnce();
    await queue.clear();
    expect(fetchMedia).toHaveBeenCalledOnce();
    expect(await disk.list()).toHaveLength(0);
    expect(queue.snapshot().rows.size).toBe(0);
  });

  it('treats storage failures and partial writes as incomplete', async () => {
    const { queue, original } = setup(disk => ({
      ...disk, commit: async () => { throw new DOMException('storage quota', 'QuotaExceededError'); },
    }));
    const req = episodeRequest(video(), 0, { proxy: null, fetchMedia: direct });
    await queue.enqueue([req]);
    expect((await status(queue, req, 'error')).message).toContain('存储空间不足');
    await original.begin('d12345678');
    await original.write('d12345678', 's0.ts', 'video/mp2t', segment);
    expect(await original.list()).toHaveLength(0);
    await queue.clear();
    await expect(original.open('d12345678', { name: 's0.ts', size: segment.length, mime: 'video/mp2t' })).rejects.toThrow();
  });

  it('synchronizes a second browser window and prevents duplicate work or orphan chunks after a clear', async () => {
    const { disk, queue } = setup();
    const peer = new MediaDownloads(() => disk);
    const req = episodeRequest(video(), 0, { fetchMedia: direct, proxy: null });
    await Promise.all([queue.load(), peer.load()]);
    expect(peer.savedWork(req.part)).toBeUndefined();
    await queue.enqueue([req]);
    const old = (await status(queue, req)).saved!;
    await peer.enqueue([req]);
    const latest = (await status(peer, req)).saved!;
    expect((await disk.list()).map(p => p.id)).toEqual([latest.id]);
    await expect(disk.open(old.id, old.files[0]!)).rejects.toThrow('不完整');
    await queue.refreshBrowserLibrary();
    expect(queue.localParts(req.part).map(p => p.id)).toEqual([latest.id]);
    await disk.begin('d123456789');
    await peer.clear();
    await expect(disk.write('d123456789', 's0.ts', 'video/mp2t', segment)).rejects.toThrow();
    await queue.refreshBrowserLibrary();
    expect(queue.localParts(req.part)).toHaveLength(0);
  });

  it('rejects non-public links and non-generated file names', () => {
    for (const link of ['file:///a', 'javascript:void(0)', 'https://localhost/a', 'http://192.168.10.1/1', 'https://a:b@example.org/test']) {
      expect(() => publicMediaUrl(link)).toThrow();
    }
    expect(() => assertPath('d12345678', '../out.mp4')).toThrow();
    expect(() => assertPath('../x', 'video.mp4')).toThrow();
    expect(formatBytes(2097152)).toBe('2.0 MB');
  });
});
