import { expect, it } from 'vitest';
import { countVoiceSessionAudios } from '../../src/domain/practiceHistory';
import { backupFileName, backupSizeInBytes, saveMobileBackup } from '../../src/platform/backupFile';

it('estimates backup audio from compact summaries without reading clip payloads', () => {
  const clips = { embeddedAudioCount: 40, localOnlyAudioCount: 1 };
  const old = { transcript: [], clipCounts: clips };
  const row = { transcript: [], clipCounts: { ...clips, encodedBytes: 16 * 1024 * 1024 } };
  expect(countVoiceSessionAudios([]).preferLight).toBe(false);
  expect(countVoiceSessionAudios([row, old])).toMatchObject({
    embeddedAudioCount: 80, localOnlyAudioCount: 2, unknown: 40, encodedBytes: 16 * 1024 * 1024, preferLight: false,
  });
  expect(countVoiceSessionAudios([row, row]).preferLight).toBe(true);
  expect(countVoiceSessionAudios([old, old, old]).preferLight).toBe(true);
});

it('saves the entire backup using the chosen directory even when the preview is truncated', async () => {
  const sample = JSON.stringify({ items: ['日常 🎧 '.repeat(4500)], notes: ['最后一条'] });
  expect(backupSizeInBytes(sample)).toBe(new TextEncoder().encode(sample).length);
  const writes: string[] = [];
  const name = await saveMobileBackup(sample, async () => ({
    createFile: (_, mime) => {
      expect(mime).toBe('application/json');
      return { write: async (s) => { writes.push(s); } };
    },
  }));
  expect(writes).toEqual([sample]);
  expect(name).toMatch(/^lumitalk-\d{8}-\d{6}-\d{3}\.json$/);
  expect(backupFileName(new Date(2030, 2, 9, 3, 2, 1, 4))).toBe('lumitalk-20300309-030201-004.json');
});

it('treats picker cancellation as a normal exit, but reports failures to open or save', async () => {
  await expect(saveMobileBackup('x', async () => { throw new Error('File picking was cancelled'); })).resolves.toBeNull();
  await expect(saveMobileBackup('x', async () => { throw new Error('denied'); })).rejects.toThrow('denied');
  await expect(saveMobileBackup('x', async () => ({
    createFile: () => ({ write: async () => { throw new Error('disk full'); } }),
  }))).rejects.toThrow('disk full');
});
