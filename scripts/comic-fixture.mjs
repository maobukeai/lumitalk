import { crc32 } from 'node:zlib';

// 无压缩、单目录的本地 CBZ。JPG 由和在线用例相同的合成图片提供。
export function makeComicZip(images, total) {
  const locals = [];
  const directory = [];
  let offset = 0;
  for (let index = 0; index < total; index++) {
    const name = Buffer.from(String(index + 1).padStart(3, '0') + '.jpg');
    const image = images[index % images.length];
    const entry = Buffer.alloc(30);
    entry.writeUInt32LE(0x04034b50);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt32LE(crc32(image), 14);
    entry.writeUInt32LE(image.length, 18);
    entry.writeUInt32LE(image.length, 22);
    entry.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    entry.copy(central, 6, 4);
    central.writeUInt32LE(offset, 42);
    locals.push(entry, name, image);
    directory.push(central, name);
    offset += entry.length + name.length + image.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(total, 8);
  end.writeUInt16LE(total, 10);
  end.writeUInt32LE(directory.reduce((sum, chunk) => sum + chunk.length, 0), 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...directory, end]);
}
