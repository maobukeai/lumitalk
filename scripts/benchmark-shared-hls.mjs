/** 仅监听本机，为每次测量提供一个所有分片共用的、按实际经过时间限速的 HTTP 服务。 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

export const networkCases = {
  'buffer-shared-3x': { rate: 3 },
  'buffer-shared-switch': { rate: 1, switchMs: 850 },
  'buffer-shared-slow': { rate: 3, slowSegment: 'index1.ts', stallMs: 750 },
};

export async function startSharedHls(scratch, stream, requests) {
  const manifest = readFileSync(join(scratch, 'index.m3u8'), 'utf8');
  const files = new Map(manifest.match(/^index\d+\.ts$/gm).map(name => [name, readFileSync(join(scratch, name))]));
  assert([...files.values()].every(file => file.length > 128 * 1024), '分片不足 128 KiB，无法验证边下边播');
  // 容量按实际 TS 大小计算，包括封装开销。3 倍速所需平均带宽的 1.4 倍。
  const seconds = [...manifest.matchAll(/^#EXTINF:([\d.]+)/gm)].reduce((s, m) => s + Number(m[1]), 0);
  const bytes = [...files.values()].reduce((sum, file) => sum + file.length, 0);
  const capacity = bytes / seconds * 3 * 1.4;
  const latencyMs = 360;
  const transfers = new Set();
  const stats = { latencyMs, capacityKbps: Math.round(capacity * 8 / 1000), maxSharing: 0, completed: 0 };
  const server = createServer((req, res) => {
    const match = req.url.match(/^\/a\/\d+\/\d+\/(index\d+\.ts)$/);
    const data = match && files.get(match[1]);
    if (!data || req.method !== 'GET') return res.writeHead(404).end();
    requests.push(req.url);
    const current = req.url.startsWith('/a/0/0/');
    if (current) stream.maxConcurrent = Math.max(stream.maxConcurrent, ++stream.active);
    res.writeHead(200, {
      'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store',
      'Content-Type': 'video/mp2t', 'Content-Length': data.length,
    });
    const transfer = {
      data, res, current, offset: 0, ready: performance.now() + latencyMs,
      slow: current && match[1] === stream.buffer.slowSegment,
    };
    transfers.add(transfer);
    res.on('close', () => {
      transfers.delete(transfer);
      if (current) stream.active--;
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    const budget = capacity * (now - last) / 1000;
    last = now;
    // 只为正在传输的请求平分带宽。等待首字节和中途暂停的分片不会占用通道。
    const sending = [...transfers].filter(t => t.ready <= now && !t.res.writableNeedDrain);
    if (!sending.length) return;
    stats.maxSharing = Math.max(stats.maxSharing, sending.length);
    const chunk = Math.floor(budget / sending.length);
    for (const t of sending) {
      const end = Math.min(t.data.length, t.offset + chunk);
      t.res.write(t.data.subarray(t.offset, end));
      t.offset = end;
      if (end === t.data.length) {
        transfers.delete(t);
        t.res.end();
        if (t.current) stats.completed++;
      } else if (t.slow && end >= t.data.length * 0.55) {
        t.ready = now + stream.buffer.stallMs;
        t.slow = false;
      }
    }
  }, 12);
  return {
    origin, stats,
    playlist: path => manifest.replace(/^index\d+\.ts$/gm, name => new URL(name, origin + path).href),
    close() {
      clearInterval(timer);
      server.close();
      server.closeAllConnections();
    },
  };
}
