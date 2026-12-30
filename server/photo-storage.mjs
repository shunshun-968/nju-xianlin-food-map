import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import sharp from 'sharp';
import { fail } from './http.mjs';

export const photoByteLimit = 8 * 1024 * 1024;
const allowed = new Set(['image/jpeg', 'image/png', 'image/webp']);
const maxPixels = 16_000_000;
const storedImage = /^(?:user|avatar|official-upload)\/[a-f0-9-]{36}\.webp$/;

export function photoFormat(bytes) {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpeg';
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP')
    return 'webp';
  return null;
}

function hasAnimation(bytes, kind) {
  if (kind === 'jpeg') return false;
  const png = kind === 'png';
  const animationChunk = png ? 'acTL' : 'ANIM';
  // libvips can decode only the default frame of an APNG. Check container
  // chunks as well, so an animated input is rejected before re-encoding.
  let offset = png ? 8 : 12;
  while (offset + (png ? 12 : 8) <= bytes.length) {
    const type = bytes.toString('ascii', offset + (png ? 4 : 0), offset + (png ? 8 : 4));
    if (type === animationChunk) return true;
    if (type === 'IEND') break;
    const size = png ? bytes.readUInt32BE(offset) : bytes.readUInt32LE(offset + 4);
    offset += size + (png ? 12 : 8 + (size % 2));
  }
  return false;
}

export function createPhotoStorage(directory) {
  const root = resolve(directory);
  const location = (key) => {
    if (!storedImage.test(key)) throw fail(404, 'IMAGE_NOT_FOUND');
    return join(root, key);
  };
  let processing = 0;
  return {
    async save(photo, directory = 'user') {
      const contentType = photo.type;
      if (!allowed.has(contentType)) throw fail(415, 'UNSUPPORTED_IMAGE');
      if (photo.size > photoByteLimit) throw fail(413, 'BODY_TOO_LARGE');
      if (processing >= 3) throw fail(429, 'UPLOAD_BUSY');
      processing++;
      try {
        const input = Buffer.from(await photo.arrayBuffer());
        const kind = photoFormat(input);
        if (!kind || `image/${kind}` !== contentType) throw fail(415, 'UNSUPPORTED_IMAGE');
        let converted;
        try {
          if (hasAnimation(input, kind)) throw new Error('Unsupported animation');
          const image = sharp(input, { limitInputPixels: maxPixels, failOn: 'warning' });
          const metadata = await image.metadata();
          if (
            metadata.format !== kind ||
            !metadata.width ||
            !metadata.height ||
            metadata.width > 6000 ||
            metadata.height > 6000 ||
            (metadata.pages ?? 1) !== 1
          )
            throw new Error('Unsupported dimensions or animation');
          converted = await image
            .rotate()
            .resize(2048, 2048, { fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 83 })
            .toBuffer({ resolveWithObject: true });
        } catch {
          throw fail(422, 'INVALID_IMAGE');
        }
        const { data, info } = converted;
        if (data.length > photoByteLimit) throw fail(413, 'BODY_TOO_LARGE');
        const id = randomUUID();
        const key = `${directory}/${id}.webp`;
        const path = location(key);
        await mkdir(join(root, directory), { recursive: true, mode: 0o700 });
        const file = await open(path, 'wx', 0o600);
        try {
          await file.writeFile(data);
          await file.sync();
        } catch (error) {
          await file.close();
          await unlink(path).catch(() => {});
          throw error;
        }
        await file.close();
        return {
          id,
          key,
          bytes: data.length,
          sha: createHash('sha256').update(data).digest('hex'),
          width: info.width,
          height: info.height,
        };
      } finally {
        processing--;
      }
    },
    async saveAvatar(photo) {
      const contentType = photo.type;
      if (!allowed.has(contentType)) throw fail(415, 'UNSUPPORTED_IMAGE');
      if (photo.size > photoByteLimit) throw fail(413, 'BODY_TOO_LARGE');
      if (processing >= 3) throw fail(429, 'UPLOAD_BUSY');
      processing++;
      try {
        const input = Buffer.from(await photo.arrayBuffer());
        const kind = photoFormat(input);
        if (!kind || `image/${kind}` !== contentType) throw fail(415, 'UNSUPPORTED_IMAGE');
        let converted;
        try {
          if (hasAnimation(input, kind)) throw new Error('Unsupported animation');
          const image = sharp(input, { limitInputPixels: maxPixels, failOn: 'warning' });
          const metadata = await image.metadata();
          if (
            metadata.format !== kind ||
            !metadata.width ||
            !metadata.height ||
            metadata.width > 6000 ||
            metadata.height > 6000 ||
            (metadata.pages ?? 1) !== 1
          )
            throw new Error('Unsupported dimensions or animation');
          converted = await image
            .rotate()
            .resize(256, 256, { fit: 'cover', position: 'centre' })
            .webp({ quality: 85 })
            .toBuffer({ resolveWithObject: true });
        } catch {
          throw fail(422, 'INVALID_IMAGE');
        }
        const { data, info } = converted;
        const id = randomUUID();
        const key = `avatar/${id}.webp`;
        await mkdir(join(root, 'avatar'), { recursive: true, mode: 0o700 });
        const file = await open(location(key), 'wx', 0o600);
        try {
          await file.writeFile(data);
          await file.sync();
        } catch (error) {
          await file.close();
          await unlink(location(key)).catch(() => {});
          throw error;
        }
        await file.close();
        return { id, key, bytes: data.length, width: info.width, height: info.height };
      } finally {
        processing--;
      }
    },
    async read(key, res, { immutable = false } = {}) {
      const file = await open(location(key), 'r').catch((error) => {
        if (error.code === 'ENOENT') throw fail(404, 'IMAGE_NOT_FOUND');
        throw error;
      });
      try {
        const { size } = await file.stat();
        res.writeHead(200, {
          'Content-Type': 'image/webp',
          'Content-Length': size,
          'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        await pipeline(file.createReadStream({ autoClose: false }), res);
      } finally {
        await file.close();
      }
    },
    async remove(key) {
      if (!storedImage.test(key)) return;
      await unlink(location(key)).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
    },
  };
}
