import { describe, expect, it, vi } from 'vitest';
import {
  extractCoverHrefFromOpf,
  extractRemoteEpubCover,
  findZipEocd,
  isRemoteEpubCoverEligibleUrl,
  parseZipCentralDirectory,
} from '../../src/infrastructure/bookSource/remoteEpubCoverExtractor';

function writeU16(arr: number[], value: number) {
  arr.push(value & 0xff, (value >>> 8) & 0xff);
}

function writeU32(arr: number[], value: number) {
  arr.push(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff);
}

/** Build a valid minimal uncompressed ZIP archive (like an EPUB) in memory. */
function buildStoredZip(files: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const enc = new TextEncoder();
  const out: number[] = [];
  const cdRecords: Array<{ nameBytes: Uint8Array; size: number; offset: number }> = [];

  for (const file of files) {
    const nameBytes = enc.encode(file.name);
    const offset = out.length;
    writeU32(out, 0x04034b50); // local header sig
    writeU16(out, 20);
    writeU16(out, 0);
    writeU16(out, 0); // method: stored
    writeU16(out, 0);
    writeU16(out, 0);
    writeU32(out, 0); // crc32 (unused by range extractor)
    writeU32(out, file.data.byteLength);
    writeU32(out, file.data.byteLength);
    writeU16(out, nameBytes.byteLength);
    writeU16(out, 0);
    for (const b of nameBytes) out.push(b);
    for (const b of file.data) out.push(b);
    cdRecords.push({ nameBytes, size: file.data.byteLength, offset });
  }

  const cdOffset = out.length;
  for (const rec of cdRecords) {
    writeU32(out, 0x02014b50); // CD header sig
    writeU16(out, 20);
    writeU16(out, 20);
    writeU16(out, 0);
    writeU16(out, 0); // stored
    writeU16(out, 0);
    writeU16(out, 0);
    writeU32(out, 0);
    writeU32(out, rec.size);
    writeU32(out, rec.size);
    writeU16(out, rec.nameBytes.byteLength);
    writeU16(out, 0);
    writeU16(out, 0);
    writeU16(out, 0);
    writeU16(out, 0);
    writeU32(out, 0);
    writeU32(out, rec.offset);
    for (const b of rec.nameBytes) out.push(b);
  }
  const cdSize = out.length - cdOffset;

  writeU32(out, 0x06054b50); // EOCD sig
  writeU16(out, 0);
  writeU16(out, 0);
  writeU16(out, cdRecords.length);
  writeU16(out, cdRecords.length);
  writeU32(out, cdSize);
  writeU32(out, cdOffset);
  writeU16(out, 0);

  return new Uint8Array(out);
}

function makeFakeRangeFetch(zipBytes: Uint8Array) {
  return vi.fn(async (_url: string, init?: RequestInit) => {
    const range = (init?.headers as Record<string, string> | undefined)?.Range ?? '';
    const total = zipBytes.byteLength;
    const suffixMatch = /^bytes=-(\d+)$/.exec(range);
    if (suffixMatch) {
      const len = Math.min(total, Number(suffixMatch[1]));
      const start = total - len;
      const slice = zipBytes.subarray(start, total);
      return new Response(new Uint8Array(slice), {
        status: 206,
        headers: {
          'Content-Range': `bytes ${start}-${total - 1}/${total}`,
          'Content-Length': String(slice.byteLength),
        },
      });
    }
    const spanMatch = /^bytes=(\d+)-(\d+)$/.exec(range);
    if (spanMatch) {
      const start = Number(spanMatch[1]);
      const end = Math.min(total - 1, Number(spanMatch[2]));
      const slice = zipBytes.subarray(start, end + 1);
      return new Response(new Uint8Array(slice), {
        status: 206,
        headers: {
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Content-Length': String(slice.byteLength),
        },
      });
    }
    return new Response(null, { status: 416 });
  });
}

function makeFakePngBytes(size = 1400): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d], 0);
  return bytes;
}

describe('remoteEpubCoverExtractor', () => {
  const oid = 'b65e7f35f8b0506bd43c4b4c4f93c5491b3336af';
  const sampleUrl = `https://raw.githubusercontent.com/CyberCommy/it-ebooks-2024-2025/${oid}/Agent.epub`;

  it('validates only safe raw.githubusercontent.com EPUB URLs as eligible', () => {
    expect(isRemoteEpubCoverEligibleUrl(sampleUrl)).toBe(true);
    expect(isRemoteEpubCoverEligibleUrl('https://example.com/book.epub')).toBe(false);
    expect(isRemoteEpubCoverEligibleUrl(`https://raw.githubusercontent.com/a/b/${oid}/file.pdf`)).toBe(false);
  });

  it('extracts a direct cover.png via HTTP Range without downloading the whole EPUB', async () => {
    const png = makeFakePngBytes(1500);
    const bigChapter = new Uint8Array(200_000);
    const zip = buildStoredZip([
      { name: 'OEBPS/Images/cover.png', data: png },
      { name: 'OEBPS/Text/chapter1.xhtml', data: bigChapter },
    ]);
    const eocd = findZipEocd(zip);
    expect(eocd).not.toBeNull();
    const entries = parseZipCentralDirectory(zip.subarray(eocd!.cdOffset, eocd!.cdOffset + eocd!.cdSize));
    expect(entries.map((e) => e.name)).toEqual(['OEBPS/Images/cover.png', 'OEBPS/Text/chapter1.xhtml']);

    const fetchImpl = makeFakeRangeFetch(zip);
    const uri = await extractRemoteEpubCover(sampleUrl, { fetchImpl });
    expect(uri).toMatch(/^data:image\/png;base64,/);
    // Only 2 Range requests: tail probe + single cover entry (never downloaded 200KB chapter!)
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('resolves non-obvious cover filenames via OPF metadata', async () => {
    const opf = `<?xml version="1.0"?>
      <package><metadata><meta name="cover" content="img-main" /></metadata>
      <manifest><item id="img-main" href="Images/b15ad583.png" media-type="image/png" /></manifest></package>`;
    expect(extractCoverHrefFromOpf(opf)).toBe('Images/b15ad583.png');

    const png = makeFakePngBytes(1600);
    const zip = buildStoredZip([
      { name: 'OEBPS/content.opf', data: new TextEncoder().encode(opf) },
      { name: 'OEBPS/Images/b15ad583.png', data: png },
    ]);
    const fetchImpl = makeFakeRangeFetch(zip);
    const uri = await extractRemoteEpubCover(sampleUrl, { fetchImpl });
    expect(uri).toMatch(/^data:image\/png;base64,/);
    expect(fetchImpl).toHaveBeenCalledTimes(3); // tail + opf + cover image
  });
});
