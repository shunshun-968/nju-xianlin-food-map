import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  createBasemapLoader,
  chunksForBounds,
  mergeMapFeatures,
  unionBounds,
  viewportBounds,
  type MapManifest,
  type FeatureChunk,
} from '../src/lib/basemap-loading';
import type { CampusBasemap } from '../src/lib/campus-basemap';
import { openBasemapStorage } from '../src/lib/basemap-storage';
import { simplifyContextRoad } from '../scripts/osm/build-runtime.mjs';

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const manifest: MapManifest = read('../public/osm/runtime/index.json');
const full: CampusBasemap = read('../public/osm/campus-render.json');
const chunk = (file: string): FeatureChunk => read(`../public/osm/runtime/${file}`);
const baseUrl = 'https://example.test/nju-xianlin-food-map/osm/runtime/';

test('prepared context roads preserve endpoints, bends and independent subpaths', () => {
  assert.equal(
    simplifyContextRoad('M0 0L1 0.14L2 0L2 2M5 5L6 5L7 5'),
    'M0 0L2 0L2 2M5 5L7 5',
  );
  for (const unsupported of ['M0 0L1 1L2 0Z', 'M0 0Q1 2 3 4', 'L1 2', 'M1 1 L2 2']) {
    assert.equal(simplifyContextRoad(unsupported), unsupported);
  }
});

test('a first visit starts core loading from the HTML manifest without a directory request or cache', async () => {
  const requests: string[] = [];
  const loader = createBasemapLoader({
    baseUrl,
    initialManifest: manifest,
    fetcher: async (url) => {
      requests.push(String(url));
      return Response.json(chunk(manifest.core.file));
    },
  });
  const directory = await loader.loadManifest();
  assert.equal(directory, manifest);
  const core = await loader.loadChunk(directory, directory.core);
  assert.equal(core.features.length, manifest.core.featureCount);
  assert.deepEqual(requests, [`${baseUrl}${manifest.core.file}`]);
});

test('missing or malformed embedded manifests fall back to the validated network directory', async () => {
  for (const initialManifest of [
    undefined,
    null,
    {},
    { ...manifest, version: 0 },
    { ...manifest, metadata: {} },
  ]) {
    let requests = 0;
    const loader = createBasemapLoader({
      baseUrl,
      initialManifest,
      fetcher: async (url) => {
        requests++;
        assert.equal(String(url), `${baseUrl}index.json`);
        return Response.json(manifest);
      },
    });
    assert.deepEqual(await loader.loadManifest(), manifest);
    assert.equal(requests, 1);
  }
});

test('runtime chunks reconstruct every original feature, order, geometry and seven venues', () => {
  const chunks = [manifest.core, ...manifest.surrounding].map((c) => chunk(c.file));
  assert.equal(
    chunks.reduce((total, c) => total + c.features.length, 0),
    full.features.length,
  );
  const merged = mergeMapFeatures(chunks);
  assert.equal(merged.length, full.features.length);
  merged.forEach(({ renderOrder, ...feature }, index) => {
    // Only numeric feature metadata is compacted to six decimal places. Paths
    // and IDs are exact, while original GeoJSON and venue coordinates are intact.
    const expected = JSON.stringify(full.features[index], (_key, value) =>
      typeof value === 'number' ? Number(value.toFixed(6)) : value,
    );
    assert.equal(JSON.stringify(feature), expected, feature.id);
  });
  assert.deepEqual(manifest.metadata.venues, full.venues);
  assert.deepEqual(manifest.metadata.bounds, full.bounds);
  const coreIds = new Set(chunks[0].features.map((f) => f.id));
  assert.ok(full.features.filter((f) => f.inCampus).every((f) => coreIds.has(f.id)));
  assert.ok(manifest.core.bytes < 700_000);
  for (const entry of [manifest.core, ...manifest.surrounding, manifest.forest]) {
    const bytes = readFileSync(new URL(`../public/osm/runtime/${entry.file}`, import.meta.url));
    assert.equal(bytes.length, entry.bytes);
    assert.ok(entry.file.includes(createHash('sha256').update(bytes).digest('hex').slice(0, 16)));
  }
});

test('responsive initial windows have full feature coverage without loading the whole map', () => {
  for (const [width, height] of [
    [2048, 1112],
    [2541, 1380],
    [1440, 1000],
    [390, 844],
  ]) {
    const [l, t, r, b] = full.bounds;
    const left = width > 700 ? 380 : 20,
      top = 100,
      bottom = height - 45;
    const scale = 1.2 * Math.min((width - left - 30) / (r - l + 90), (bottom - top) / (b - t + 90));
    const transform = {
      x: left + (width - left) / 2 - ((l + r) / 2) * scale,
      y: top + (bottom - top) / 2 - ((t + b) / 2) * scale,
      scale,
      zoom: 1.2,
    };
    const view = viewportBounds(transform, { width, height });
    const priority = unionBounds(full.bounds, viewportBounds(transform, { width, height }, 80));
    const selected = chunksForBounds(manifest, priority);
    const ids = new Set(
      mergeMapFeatures([chunk(manifest.core.file), ...selected.map((c) => chunk(c.file))]).map(
        (f) => f.id,
      ),
    );
    for (const f of full.features) {
      const a = f.bounds;
      if (a[0] <= view[2] && a[2] >= view[0] && a[1] <= view[3] && a[3] >= view[1])
        assert.ok(ids.has(f.id), `${width}: missing ${f.id}`);
    }
    assert.ok(selected.length < manifest.surrounding.length, `${width}: loaded every chunk`);
  }
});

test('concurrent requests share one fetch and parsed object; later visits reuse persistent cache', async () => {
  let requests = 0;
  const stored = new Map<string, Response>();
  const cache = {
    match: async (key: RequestInfo | URL) => stored.get(String(key))?.clone(),
    put: async (key: RequestInfo | URL, response: Response) => {
      stored.set(String(key), response.clone());
    },
    delete: async (key: RequestInfo | URL) => stored.delete(String(key)),
  };
  const fetcher: typeof fetch = async () => {
    requests++;
    return Response.json(chunk(manifest.core.file));
  };
  const options = { baseUrl, fetcher, openCache: async () => cache };
  const first = createBasemapLoader(options);
  const [a, b] = await Promise.all([
    first.loadChunk(manifest, manifest.core),
    first.loadChunk(manifest, manifest.core),
  ]);
  assert.equal(requests, 1);
  assert.equal(a, b);
  assert.equal(await first.loadChunk(manifest, manifest.core), a);
  const second = createBasemapLoader(options);
  assert.deepEqual(await second.loadChunk(manifest, manifest.core), a);
  assert.equal(requests, 1);
});

test('failed requests retry, corrupt cache falls back, and storage denial does not block loading', async () => {
  let requests = 0;
  const cache = {
    match: async () => Response.json({ broken: true }),
    put: async () => {},
    delete: async () => true,
  };
  const loader = createBasemapLoader({
    baseUrl,
    openCache: async () => cache,
    fetcher: async () => {
      requests++;
      if (requests === 1) return new Response('offline', { status: 503 });
      return Response.json(chunk(manifest.core.file));
    },
  });
  await assert.rejects(loader.loadChunk(manifest, manifest.core), /503/);
  assert.ok((await loader.loadChunk(manifest, manifest.core)).features.length);
  assert.equal(requests, 2);
  const denied = createBasemapLoader({
    baseUrl,
    openCache: async () => {
      throw new Error('denied');
    },
    fetcher: async () => Response.json(chunk(manifest.core.file)),
  });
  assert.ok((await denied.loadChunk(manifest, manifest.core)).features.length);
});

test('new map revisions cannot reuse the old parsed cache', async () => {
  let requests = 0;
  const loader = createBasemapLoader({
    baseUrl,
    fetcher: async () => {
      requests++;
      return Response.json(chunk(manifest.core.file));
    },
  });
  await loader.loadChunk(manifest, manifest.core);
  await loader.loadChunk({ ...manifest, revision: 'next-revision' }, manifest.core);
  assert.equal(requests, 2);
});

test('queued visible chunks take precedence over background prefetch with bounded concurrency', async () => {
  const starts: string[] = [];
  const releases: (() => void)[] = [];
  const loader = createBasemapLoader({
    baseUrl,
    fetcher: async (input) => {
      starts.push(String(input));
      await new Promise<void>((resolve) => releases.push(resolve));
      return Response.json(chunk(manifest.core.file));
    },
  });
  const assets = ['one', 'two', 'background', 'visible'].map((id) => ({
    ...manifest.core,
    id,
    file: `${id}.json`,
  }));
  const a = loader.loadChunk(manifest, assets[0]),
    b = loader.loadChunk(manifest, assets[1]);
  const c = loader.loadChunk(manifest, assets[2], true),
    d = loader.loadChunk(manifest, assets[3]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(starts.length, 2);
  releases.shift()!();
  await a;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(starts[2].endsWith('visible.json'));
  releases.shift()!();
  await b;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(starts[3].endsWith('background.json'));
  releases.splice(0).forEach((release) => release());
  await Promise.all([c, d]);
});

test('slow cache writes do not delay decoded map data', async () => {
  let finishWrite: () => void = () => {};
  const writing = new Promise<void>((resolve) => {
    finishWrite = resolve;
  });
  const loader = createBasemapLoader({
    baseUrl,
    openCache: async () => ({
      match: async () => undefined,
      put: () => writing,
      delete: async () => false,
    }),
    fetcher: async () => Response.json(chunk(manifest.core.file)),
  });
  try {
    const loaded = await Promise.race([
      loader.loadChunk(manifest, manifest.core),
      new Promise<never>((_, reject) => {
        const timeout = setTimeout(() => reject(new Error('map waited for disk cache')), 1000);
        timeout.unref();
      }),
    ]);
    assert.equal(loaded.features.length, manifest.core.featureCount);
  } finally {
    finishWrite();
  }
});

test('a queued prefetch promoted into view keeps one request and moves ahead of older background work', async () => {
  const starts: { url: string; priority?: string }[] = [];
  const releases: (() => void)[] = [];
  const loader = createBasemapLoader({
    baseUrl,
    fetcher: async (input, options) => {
      starts.push({ url: String(input), priority: options?.priority });
      await new Promise<void>((resolve) => releases.push(resolve));
      return Response.json(chunk(manifest.core.file));
    },
  });
  const assets = ['active-a', 'active-b', 'older-prefetch', 'now-visible'].map((id) => ({
    ...manifest.core,
    id,
    file: `${id}.json`,
  }));
  const a = loader.loadChunk(manifest, assets[0]);
  const b = loader.loadChunk(manifest, assets[1]);
  const older = loader.loadChunk(manifest, assets[2], true);
  const prefetched = loader.loadChunk(manifest, assets[3], true);
  const visible = loader.loadChunk(manifest, assets[3]);
  assert.equal(prefetched, visible);
  await new Promise((resolve) => setTimeout(resolve, 0));
  releases.shift()!();
  await a;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(starts[2], { url: `${baseUrl}now-visible.json`, priority: 'high' });
  releases.shift()!();
  await b;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(starts[3].url, `${baseUrl}older-prefetch.json`);
  releases.splice(0).forEach((resolve) => resolve());
  await Promise.all([older, visible]);
  assert.equal(starts.length, 4);
});

test('metadata-only revisions reuse hashed geometry, but never stale unhashed files', async () => {
  const stores = new Map<string, Map<string, Response>>();
  const previous = new Map<string, Response>([
    [`${baseUrl}${manifest.core.file}`, Response.json(chunk(manifest.core.file))],
    [`${baseUrl}index.json`, Response.json({ revision: 'old' })],
  ]);
  stores.set('unrelated-app', new Map());
  stores.set('nju-basemap-v1-previous', previous);
  const storage = {
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    open: async (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const entries = stores.get(name)!;
      return {
        match: async (key: RequestInfo | URL) => entries.get(String(key))?.clone(),
        put: async (key: RequestInfo | URL, value: Response) => {
          entries.set(String(key), value.clone());
        },
        delete: async (key: RequestInfo | URL) => entries.delete(String(key)),
      };
    },
  } as unknown as CacheStorage;
  const cache = await openBasemapStorage(storage, 'next');
  const saved = await cache.match(`${baseUrl}${manifest.core.file}`);
  assert.equal((await saved?.json()).features.length, manifest.core.featureCount);
  assert.equal(await cache.match(`${baseUrl}index.json`), undefined);
  assert.ok(stores.get('nju-basemap-v1-next')?.has(`${baseUrl}${manifest.core.file}`));
  assert.ok(stores.has('unrelated-app'));
});
