import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';

const [originals = 'public/media/windows', previews = 'public/media/window-previews'] = process.argv.slice(2);
const maxSide = 768;
let inputBytes = 0;
let outputBytes = 0;
let count = 0;

for (const venue of await readdir(originals, { withFileTypes: true })) {
  if (!venue.isDirectory() || !/^[a-z0-9-]+$/.test(venue.name)) continue;
  const source = join(originals, venue.name);
  const target = join(previews, venue.name);
  await mkdir(target, { recursive: true });
  for (const photo of await readdir(source, { withFileTypes: true })) {
    if (!photo.isFile() || !/^[a-z0-9-]+\.webp$/.test(photo.name)) continue;
    const input = await readFile(join(source, photo.name));
    const image = sharp(input);
    const { width, height } = await image.metadata();
    const compact = await image
      .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 76 })
      .toBuffer();
    const result = compact.length < input.length || Math.max(width, height) > maxSide ? compact : input;
    await writeFile(join(target, photo.name), result);
    count++;
    inputBytes += input.length;
    outputBytes += result.length;
  }
}
if (!count) throw new Error('No window photos were prepared');
console.log(JSON.stringify({ count, maxSide, inputBytes, outputBytes }));
