import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBuilding } from '../src/models/exteriors/tenth-building.js';

function pack(attribute) {
  const { array, itemSize, normalized } = attribute;
  return {
    type: array.constructor.name,
    itemSize,
    normalized,
    array: Buffer.from(array.buffer, array.byteOffset, array.byteLength).toString('base64'),
  };
}

/** Fold only byte-identical vertices, keeping triangle order and every attribute intact. */
export function packExactGeometry(source) {
  const attributes = Object.entries(source.attributes).map(([name, attribute]) => {
    if (!(attribute.array instanceof Float32Array))
      throw new Error(`Unexpected attribute type in prepared model: ${name}`);
    return {
      name,
      attribute,
      words: new Uint32Array(
        attribute.array.buffer,
        attribute.array.byteOffset,
        attribute.array.length,
      ),
      unique: [],
    };
  });
  const seen = new Map();
  const indices = [];
  for (let vertex = 0; vertex < source.getAttribute('position').count; vertex++) {
    const key = attributes
      .map(({ attribute, words }) => {
        const offset = vertex * attribute.itemSize;
        return words.subarray(offset, offset + attribute.itemSize).join(',');
      })
      .join('/');
    if (!seen.has(key)) {
      seen.set(key, seen.size);
      for (const { attribute, words, unique } of attributes) {
        const offset = vertex * attribute.itemSize;
        unique.push(...words.subarray(offset, offset + attribute.itemSize));
      }
    }
    indices.push(seen.get(key));
  }
  const Index = seen.size <= 65536 ? Uint16Array : Uint32Array;
  return {
    data: {
      index: pack({ array: Index.from(indices), itemSize: 1, normalized: false }),
      attributes: Object.fromEntries(
        attributes.map(({ name, attribute, unique }) => [
          name,
          pack({
            itemSize: attribute.itemSize,
            normalized: attribute.normalized,
            array: new Float32Array(Uint32Array.from(unique).buffer),
          }),
        ]),
      ),
    },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const output = process.argv[2];
  if (!output) throw new Error('Usage: node scripts/prepare-exterior-model.mjs OUTPUT_DIRECTORY');
  const batches = {};
  const model = createBuilding({
    // Only geometry is exported. The browser still paints the original signs and materials.
    createCanvas: () => ({ getContext: () => ({ fillRect() {}, fillText() {} }) }),
    captureBatch(layer, index, count, source) {
      (batches[layer] ??= [])[index] = { count, geometry: packExactGeometry(source) };
    },
  });
  model.dispose();
  if (!Object.keys(batches).length) throw new Error('No exterior model batches were generated');
  const data = Buffer.from(JSON.stringify(batches));
  const digest = createHash('sha256').update(data).digest('hex').slice(0, 16);
  const filename = `tenth-batches.${digest}.json`;
  await mkdir(output, { recursive: true });
  await writeFile(join(output, filename), data);
  console.log(filename);
}
