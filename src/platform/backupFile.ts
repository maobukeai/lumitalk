/** Use the system folder picker. The selected folder may be a SAF URI, not a file path. */
type Destination = {
  createFile(name: string, mime: string): { write(contents: string): Promise<void> };
};

async function pickFolder(): Promise<Destination> {
  const { Directory } = require('expo-file-system') as typeof import('expo-file-system');
  return Directory.pickDirectoryAsync();
}

export function backupFileName(date = new Date(), omitAudio = false) {
  // Keep device-local time in the name and avoid colliding with an earlier export.
  const two = (v: number) => String(v).padStart(2, '0');
  return `lumitalk-${omitAudio ? 'text-' : ''}${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}-${String(date.getMilliseconds()).padStart(3, '0')}.json`;
}

export async function saveMobileBackup(
  text: string,
  chooseDirectory = pickFolder,
  omitAudio = false,
): Promise<string | null> {
  let directory: Destination;
  try {
    directory = await chooseDirectory();
  } catch (error) {
    if (/cancel/i.test(String((error as { code?: unknown })?.code) + ' ' + String(error))) return null;
    throw error;
  }
  const name = backupFileName(new Date(), omitAudio);
  const output = directory.createFile(name, 'application/json');
  await output.write(text);
  return name;
}

export function backupSizeInBytes(text: string) {
  // Compute UTF-8 size without allocating a second, potentially very large JSON buffer.
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const cp = text.codePointAt(i)!;
    bytes += cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4;
    if (cp > 65535) i++;
  }
  return bytes;
}
