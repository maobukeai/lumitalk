/**
 * Generate offline character mappings using Node's built-in ICU. No network or downloaded tables.
 * Use node scripts/build-gb18030-index.mjs --check to compare with the checked-in version.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const output = new URL('../src/infrastructure/documents/gb18030-index.json', import.meta.url);
const decoder = new TextDecoder('gb18030', { fatal: true, ignoreBOM: true });
const rows = [];
for (let first = 0x81; first <= 0xfe; ++first) {
  let row = '';
  for (let next = 0x40; next <= 0xfe; ++next) {
    if (next !== 0x7f) row += decoder.decode(Uint8Array.of(first, next));
  }
  assert.equal(row.length, 190);
  rows.push(row);
}
const ranges = [];
const bytes = new Uint8Array(4);
let pointer = 0;
for (bytes[0] = 0x81; bytes[0] <= 0xfe; bytes[0]++) {
  for (bytes[1] = 0x30; bytes[1] <= 0x39; bytes[1]++) {
    for (bytes[2] = 0x81; bytes[2] <= 0xfe; bytes[2]++) {
      for (bytes[3] = 0x30; bytes[3] <= 0x39; bytes[3]++, pointer++) {
        let cp;
        try { cp = decoder.decode(bytes).codePointAt(0); } catch { continue; }
        const last = ranges.at(-1);
        if (last && last[1] + 1 === pointer && last[2] + pointer - last[0] === cp) {
          last[1] = pointer;
        } else {
          ranges.push([pointer, pointer, cp]);
        }
      }
    }
  }
}
assert.equal(pointer, 1587600);
assert.deepEqual(ranges.at(-1), [189000, 1237575, 65536]);
const lines = list => list.map(item => '    ' + JSON.stringify(item)).join(',\n');
const json = '{\n  "rows": [\n' + lines(rows) + '\n  ],\n  "ranges": [\n' + lines(ranges) + '\n  ]\n}\n';
if (process.argv.includes('--check')) {
  assert(readFileSync(output, 'utf8').replace(/\r\n/g, '\n') === json,
    'Local GB18030 mappings differ. Compare the Node/ICU version before updating.');
} else {
  writeFileSync(output, json);
}
console.log(JSON.stringify({icu:process.versions.icu, pairs:rows.length * 190, ranges:ranges.length, bytes:Buffer.byteLength(json)}));
