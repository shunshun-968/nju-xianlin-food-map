import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { createBuilding } from '../src/models/exteriors/tenth-building.js';

const output = process.argv[2];
if (!output) throw new Error('Usage: node scripts/prepare-exterior-model.mjs OUTPUT_DIRECTORY');
function pack(attribute) {
  const { array, itemSize, normalized } = attribute;
  return {
    type: array.constructor.name,
    itemSize,
    normalized,
    array: Buffer.from(array.buffer, array.byteOffset, array.byteLength).toString('base64'),
  };
}

const batches = {};
const model = createBuilding({
  // Only geometry is exported. The browser still paints the original signs and materials.
  createCanvas: () => ({ getContext: () => ({ fillRect() {}, fillText() {} }) }),
  captureBatch(layer, index, count, source) {
    const compact = mergeVertices(source, 0.000001);
    (batches[layer] ??= [])[index] = {
      count,
      geometry: { data: {
        index: pack(compact.index),
        attributes: Object.fromEntries(
          Object.entries(compact.attributes).map(([name, attribute]) => [name, pack(attribute)]),
        ),
      } },
    };
    compact.dispose();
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
