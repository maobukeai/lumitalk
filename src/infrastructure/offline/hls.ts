import { parsePublicVideoHttpUrl } from '../video/macCmsClient';
import { parseHlsVideoLevel } from '../video/videoResolution';
import { DownloadIssue, type SavedMedia } from './model';
import { describeDownload, selectDownloadLevel, type DownloadVideoOptions } from './videoQuality';

export interface ByteRange { start: number; length: number }
export interface Segment {
  url: string;
  name: string;
  range?: ByteRange;
  mime: string;
}
export interface PlaylistText { url: string; text: string }
export interface HlsPlan {
  segments: Segment[];
  playlists: Array<{ name: string; text: string }>;
  videoQuality?: SavedMedia['videoQuality'];
}

export const LIVE_MESSAGE = '直播没有固定结束时间，无法下载。请选择点播影片。';
const protectedMessage = '该影片使用加密或版权保护，无法离线保存。';
const invalid = () => new DownloadIssue('播放列表不完整或格式不支持，请换一条线路。');
const MAX_SEGMENTS = 24000;
export const MAX_ASSET_BYTES = 96 * 1024 * 1024;

export function publicMediaUrl(raw: string, base?: string): string {
  let url: URL;
  try { url = new URL(raw.trim(), base); }
  catch { throw invalid(); }
  url.hash = '';
  if (url.username || url.password || !parsePublicVideoHttpUrl(url.href)) {
    throw new DownloadIssue('来源提供的媒体地址无效或不可下载。');
  }
  return url.href;
}

function attr(line: string, key: string) {
  const match = new RegExp('(?:^|[:,])\\s*' + key + '=(?:"([^"]*)"|([^,]*))', 'i').exec(line);
  return (match?.[1] ?? match?.[2] ?? '').trim();
}

function parseRange(value: string, previous?: { url: string; end: number }, url?: string): ByteRange {
  const parts = /^(\d+)(?:@(\d+))?$/.exec(value);
  if (!parts) throw invalid();
  const length = Number(parts[1]);
  const start = parts[2] ? Number(parts[2]) : previous && previous.url === url ? previous.end : NaN;
  if (!Number.isSafeInteger(start + length) || start < 0 || length < 1 || length > MAX_ASSET_BYTES) {
    throw invalid();
  }
  return { start, length };
}

function splitManifest(text: string) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines[0] !== '#EXTM3U') throw invalid();
  if (lines.some(l => /^#EXT-X-(?:SESSION-)?KEY:/i.test(l) && attr(l, 'METHOD') !== 'NONE')) {
    throw new DownloadIssue(protectedMessage);
  }
  return lines;
}

function formatFor(url: string, init: boolean, fragmented: boolean): [string, string] {
  if (init) return ['mp4', 'video/mp4'];
  if (/\.aac(?:$|\?)/i.test(url)) return ['aac', 'audio/aac'];
  if (/\.mp3(?:$|\?)/i.test(url)) return ['mp3', 'audio/mpeg'];
  if (fragmented || /\.(?:m4s|mp4|m4a)(?:$|\?)/i.test(url)) return ['m4s', 'video/mp4'];
  return ['ts', 'video/mp2t'];
}

/** 只保留点播所需的标签，逐个重新生成本机 URI，确保播放时不会请求远程地址。 */
function collectTrack(lines: string[], base: string, plan: HlsPlan) {
  if (!lines.includes('#EXT-X-ENDLIST')) throw new DownloadIssue(LIVE_MESSAGE);
  const local: string[] = ['#EXTM3U'];
  let pending = false;
  let rangeText: string | undefined;
  let previous: { url: string; end: number } | undefined;
  let fragmented = false;
  let count = 0;
  const register = (raw: string, init: boolean, byteRange?: string) => {
    if (!raw || raw.includes('{$') || plan.segments.length >= MAX_SEGMENTS) throw invalid();
    const url = publicMediaUrl(raw, base);
    const range = byteRange ? parseRange(byteRange, previous, url) : undefined;
    previous = range ? { url, end: range.start + range.length } : undefined;
    const [ext, mime] = formatFor(url, init, fragmented);
    const name = 's' + plan.segments.length + '.' + ext;
    plan.segments.push({ url, range, name, mime });
    return name;
  };
  for (const line of lines.slice(1)) {
    if (line === '#EXT-X-ENDLIST') break;
    if (/^#EXT-X-(?:VERSION|TARGETDURATION|MEDIA-SEQUENCE|DISCONTINUITY-SEQUENCE):\d+$/.test(line) ||
        line === '#EXT-X-DISCONTINUITY' || line === '#EXT-X-INDEPENDENT-SEGMENTS' ||
        line === '#EXT-X-PLAYLIST-TYPE:VOD') {
      local.push(line);
    } else if (line.startsWith('#EXT-X-MAP:')) {
      const name = register(attr(line, 'URI'), true, attr(line, 'BYTERANGE'));
      fragmented = true;
      local.push('#EXT-X-MAP:URI="' + name + '"');
    } else if (line.startsWith('#EXTINF:')) {
      const duration = Number(line.slice(8).split(',')[0]);
      if (pending || !Number.isFinite(duration) || duration <= 0) throw invalid();
      local.push('#EXTINF:' + duration + ',');
      pending = true;
    } else if (line.startsWith('#EXT-X-BYTERANGE:')) {
      if (rangeText) throw invalid();
      rangeText = line.slice(line.indexOf(':') + 1);
    } else if (/^#EXT-X-(?:GAP|SKIP|I-FRAMES-ONLY)/.test(line)) {
      throw invalid();
    } else if (!line.startsWith('#')) {
      if (!pending) throw invalid();
      local.push(register(line, false, rangeText));
      pending = false;
      rangeText = undefined;
      count += 1;
    }
  }
  if (pending || rangeText !== undefined || count === 0) throw invalid();
  return local.join('\n') + '\n#EXT-X-ENDLIST\n';
}

export async function planHls(
  source: string, load: (url: string) => Promise<PlaylistText>, options: DownloadVideoOptions = {},
): Promise<HlsPlan> {
  const plan: HlsPlan = { segments: [], playlists: [] };
  const seen = new Set<string>();
  let current = publicMediaUrl(source);
  let audio: string | undefined;
  let bandwidth = 0;
  for (let depth = 0; depth < 6; depth++) {
    if (seen.has(current)) throw invalid();
    seen.add(current);
    const media = await load(current);
    const lines = splitManifest(media.text);
    const variants = lines.flatMap((l, i) => {
      if (!l.startsWith('#EXT-X-STREAM-INF:')) return [];
      const uri = lines[i + 1];
      if (!uri || uri.startsWith('#')) return [];
      return [{ url: uri, ...parseHlsVideoLevel(l), group: attr(l, 'AUDIO') }];
    });
    if (variants.length === 0) {
      const track = collectTrack(lines, media.url, plan);
      if (!audio) {
        plan.playlists.push({ name: 'index.m3u8', text: track });
      } else {
        const audioTrack = await load(audio);
        const sound = collectTrack(splitManifest(audioTrack.text), audioTrack.url, plan);
        plan.playlists.push({ name: 'track0.m3u8', text: track }, { name: 'track1.m3u8', text: sound },
          { name: 'index.m3u8', text: [
            '#EXTM3U', '#EXT-X-VERSION:7',
            '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="main",NAME="Audio",DEFAULT=YES,AUTOSELECT=YES,URI="track1.m3u8"',
            '#EXT-X-STREAM-INF:BANDWIDTH=' + (bandwidth || 3000000) +
              (plan.videoQuality ? ',RESOLUTION=' + plan.videoQuality.width + 'x' + plan.videoQuality.height : '') +
              ',AUDIO="main"',
            'track0.m3u8', '',
          ].join('\n') });
      }
      return plan;
    }
    if (variants.length > 256) throw invalid();
    const chosen = await selectDownloadLevel(variants, options);
    plan.videoQuality = describeDownload(chosen) ?? plan.videoQuality;
    if (chosen.group) {
      const tracks = lines.filter(l => l.startsWith('#EXT-X-MEDIA:') &&
        attr(l, 'TYPE') === 'AUDIO' && attr(l, 'GROUP-ID') === chosen.group);
      const primary = tracks.find(l => attr(l, 'DEFAULT') === 'YES') ?? tracks[0];
      const uri = primary && attr(primary, 'URI');
      if (uri) audio = publicMediaUrl(uri, media.url);
    }
    if (chosen.bitrate && Number.isSafeInteger(chosen.bitrate)) bandwidth = chosen.bitrate;
    current = publicMediaUrl(chosen.url, media.url);
  }
  throw invalid();
}
