import assert from 'node:assert/strict';
import test from 'node:test';
import { catalog } from '../src/data/catalog';
import { loadExteriorModel } from '../src/data/exterior-buildings';
import {
  getEffectiveStallPhotoKeys,
  getStallExtractedFoods,
  highlightTextParts,
  searchFoodCatalog,
} from '../src/lib/food-search';

test('multi-photo stalls exclude later panorama photos that contain earlier photo content', () => {
  // Fifth canteen: close-up kept, counter panorama excluded
  assert.deepEqual(getEffectiveStallPhotoKeys('v-456-f2-shicheng-ziwei-w1'), [
    'windows/c5/c5-03.webp',
  ]);
  const c5w1Foods = getStallExtractedFoods('v-456-f2-shicheng-ziwei-w1');
  assert.ok(c5w1Foods.includes('牛肉辛拉面'));
  assert.ok(!c5w1Foods.includes('鸭血粉丝汤'), 'c5-01 panorama text must not leak into w1');

  assert.deepEqual(getEffectiveStallPhotoKeys('v-456-f2-nanzhou-beimian-w1'), [
    'windows/c5/c5-20.webp',
  ]);
  const nanzhouW1Foods = getStallExtractedFoods('v-456-f2-nanzhou-beimian-w1');
  assert.ok(nanzhouW1Foods.includes('豆腐脑'));
  assert.ok(!nanzhouW1Foods.includes('油条'), 'c5-18 panorama text must not leak into w1');

  // Twelfth canteen: close-up kept, section panorama excluded
  assert.deepEqual(getEffectiveStallPhotoKeys('v-1112-f2-global-w3'), [
    'windows/c12/c12-05.webp',
  ]);
  const weikongFoods = getStallExtractedFoods('v-1112-f2-global-w3');
  assert.ok(weikongFoods.includes('油泼面'));
  assert.ok(!weikongFoods.includes('临榆炸鸡腿'), 'c12-01 panorama must not leak into global-w3');

  assert.deepEqual(getEffectiveStallPhotoKeys('v-1112-f2-regional-w4'), [
    'windows/c12/c12-17.webp',
  ]);
  const waxiangFoods = getStallExtractedFoods('v-1112-f2-regional-w4');
  assert.ok(waxiangFoods.includes('瓦香鸡'));
  assert.ok(!waxiangFoods.includes('广式烧腊'), 'c12-04 panorama must not leak into regional-w4');

  // Minzu canteen: close-up kept, wide shot excluded
  assert.deepEqual(getEffectiveStallPhotoKeys('v-891-f1-lanzhou-w1'), [
    'windows/minzu/minzu-05.webp',
  ]);
  assert.ok(!getStallExtractedFoods('v-891-f1-lanzhou-w1').includes('小哥脆皮鸡排饭'));
  assert.deepEqual(getEffectiveStallPhotoKeys('v-891-f1-lanzhou-w2'), [
    'windows/minzu/minzu-06.webp',
  ]);
  assert.ok(!getStallExtractedFoods('v-891-f1-lanzhou-w2').includes('兰州拉面'));
  assert.deepEqual(getEffectiveStallPhotoKeys('v-891-f1-bianchui-w1'), [
    'windows/minzu/minzu-07.webp',
  ]);
  assert.ok(!getStallExtractedFoods('v-891-f1-bianchui-w1').includes('土豆拌饭'));

  // Ninan hut & South gate cart exclude redundant wider shots while preserving distinct boards
  const hutPhotos = getEffectiveStallPhotoKeys('v-hut-f1-service');
  assert.ok(hutPhotos.includes('windows/hut/hut-breakfast-prices.webp'));
  assert.ok(hutPhotos.includes('windows/hut/hut-05.webp'));
  assert.ok(!hutPhotos.includes('windows/hut/hut-breakfast-menu.webp'));
  assert.ok(!hutPhotos.includes('windows/hut/hut-dinner-12.webp'));
  assert.ok(!hutPhotos.includes('windows/hut/hut-dinner-13.webp'));

  const cartPhotos = getEffectiveStallPhotoKeys('v-south-f1-cart');
  assert.ok(cartPhotos.includes('windows/south-cart/day-03.webp'));
  assert.ok(!cartPhotos.includes('windows/south-cart/night-06.webp'));
  assert.ok(!cartPhotos.includes('windows/south-cart/night-08.webp'));
});

test('relevance search finds foods across all canteens and maps directly to valid windows', () => {
  const beefNoodle = searchFoodCatalog(catalog, '牛肉面');
  assert.ok(beefNoodle.results.length >= 4);
  assert.ok(beefNoodle.matchedVenueIds.has('v-456'));
  assert.ok(beefNoodle.matchedVenueIds.has('v-891'));
  assert.ok(beefNoodle.matchedVenueIds.has('v-1112'));
  // Exact 牛肉面 stalls rank near the top
  assert.ok(
    beefNoodle.results
      .slice(0, 3)
      .some((r) => r.stallId === 'v-1112-f2-regional-w1' || r.stallId === 'v-456-f1-xibei-w1'),
  );

  // Every result points to an existing venue/floor/stall for direct jump
  for (const r of beefNoodle.results) {
    const stall = catalog.stalls.find((s) => s.id === r.stallId);
    const floor = catalog.floors.find((f) => f.id === r.floorId);
    const venue = catalog.venues.find((v) => v.id === r.venueId);
    assert.ok(stall && floor && venue);
    assert.equal(stall.floorId, floor.id);
    assert.equal(floor.venueId, venue.id);
    assert.ok(r.canteenName.length > 0);
  }

  // Standalone venues searchable by photo-extracted foods
  const milkTea = searchFoodCatalog(catalog, '珍珠奶茶');
  assert.equal(milkTea.results[0]?.stallId, 'v-hut-f1-service');
  assert.equal(milkTea.results[0]?.canteenName, '呢喃小屋');
  assert.ok(milkTea.matchedVenueIds.has('v-hut'));

  const riceRoll = searchFoodCatalog(catalog, '乌米饭团');
  assert.equal(riceRoll.results[0]?.stallId, 'v-south-f1-cart');
  assert.equal(riceRoll.results[0]?.canteenName, '南门餐车');

  const yifu = searchFoodCatalog(catalog, '萝卜丝饼', { filter: 'cart' });
  assert.equal(yifu.results[0]?.stallId, 'v-yifu-f1-kiosk');
  assert.equal(yifu.results[0]?.canteenName, '逸夫楼休闲食坊');
});

test('building-scoped search highlights only the matching floor entrances', () => {
  // 辛拉面 in 四五六食堂 only exists in 第五食堂 (v-456-f2)
  const in456 = searchFoodCatalog(catalog, '辛拉面', { venueId: 'v-456' });
  assert.deepEqual([...in456.matchedFloorIds], ['v-456-f2']);
  assert.equal(in456.results[0]?.stallId, 'v-456-f2-shicheng-ziwei-w1');
  assert.equal(in456.results[0]?.canteenName, '第五食堂');

  // 鸡鸣汤包 in 民族食堂八九食堂 only exists in 第九食堂 (v-891-f3)
  const in891 = searchFoodCatalog(catalog, '鸡鸣汤包', { venueId: 'v-891' });
  assert.deepEqual([...in891.matchedFloorIds], ['v-891-f3']);
  assert.equal(in891.results[0]?.stallId, 'v-891-f3-jimingtangbao-w1');

  // Multi-token canteen + food query with numeric alias
  const alias = searchFoodCatalog(catalog, '12食堂 瓦香鸡');
  assert.equal(alias.results[0]?.stallId, 'v-1112-f2-regional-w4');
  assert.equal(alias.results[0]?.canteenName, '第十二食堂');

  // Identical twin windows in 4th canteen are collapsed cleanly
  const mixian = searchFoodCatalog(catalog, '蒙自源');
  assert.equal(
    mixian.results.filter((r) => r.floorId === 'v-456-f1').length,
    1,
    'twin w1/w2 windows with identical name and photo should collapse to one result',
  );
});

test('synonym matching and highlight parts work cleanly', () => {
  const tomatoEgg = searchFoodCatalog(catalog, '西红柿炒蛋');
  assert.ok(tomatoEgg.results.some((r) => r.matchedFoods.includes('番茄炒蛋')));

  const parts = highlightTextParts('招牌沙茶牛肉面', '牛肉面');
  assert.deepEqual(parts, [
    { text: '招牌沙茶', match: false },
    { text: '牛肉面', match: true },
  ]);
});

test('exterior 3D building models support highlighting multiple entrances simultaneously', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement() {
        const ctx = new Proxy<Record<string, unknown>>(
          {},
          {
            get: (_t, prop) =>
              prop === 'measureText' ? () => ({ width: 40 }) : () => undefined,
          },
        );
        return { width: 256, height: 256, getContext: () => ctx };
      },
    },
  });
  try {
    const model = (await loadExteriorModel('v-456', catalog))!;
    assert.ok(model);
    try {
      model.setSelected(new Set(['fourth-east', 'sixth-east']));
      const glowing = new Set<string>();
      model.group.traverse((obj) => {
        if ('isMesh' in obj && obj.isMesh) {
          const mat = (obj as { material?: { emissiveIntensity?: number } }).material;
          if (mat && (mat.emissiveIntensity ?? 0) > 0.4) {
            glowing.add(obj.uuid);
          }
        }
      });
      assert.ok(glowing.size >= 2, 'at least two entrance strips should glow simultaneously');
      model.setSelected('fifth-south');
      model.setSelected(null);
    } finally {
      model.dispose();
    }
  } finally {
    if (original) Object.defineProperty(globalThis, 'document', original);
    else delete (globalThis as { document?: unknown }).document;
  }
});
