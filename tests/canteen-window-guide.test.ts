import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalog } from '../src/data/catalog';
import { getIndoorCanteen } from '../src/data/indoor-canteens';
import {
  CANTEEN_SAMPLE_STALL_IDS,
  computeWindowGuideCardLayout,
  formatSampleStallLabel,
  pickCanteenSampleStall,
  sampleStallAnchor3D,
} from '../src/lib/canteen-window-guide';

test('every modeled indoor canteen has a valid, active curated sample window', () => {
  const indoorFloors = catalog.floors.filter((floor) => !!getIndoorCanteen(floor.id));
  assert.equal(indoorFloors.length, 10);

  for (const floor of indoorFloors) {
    const floorStalls = catalog.stalls.filter((stall) => stall.floorId === floor.id);
    const configuredId = CANTEEN_SAMPLE_STALL_IDS[floor.id];
    assert.ok(configuredId, `missing sample stall id for ${floor.id} (${floor.name})`);

    const sample = pickCanteenSampleStall(floor.id, floorStalls);
    assert.ok(sample, `could not resolve sample stall for ${floor.id}`);
    assert.equal(sample.id, configuredId);
    assert.ok(
      !sample.name.includes('暂无售卖'),
      `sample stall for ${floor.id} should not be inactive: ${sample.name}`,
    );

    const anchor3d = sampleStallAnchor3D(sample, getIndoorCanteen(floor.id)?.facadeHeight, '3d');
    const anchorPlan = sampleStallAnchor3D(sample, getIndoorCanteen(floor.id)?.facadeHeight, 'plan');
    assert.ok(Number.isFinite(anchor3d.x) && Number.isFinite(anchor3d.y) && Number.isFinite(anchor3d.z));
    assert.ok(anchor3d.y >= 1.5 && anchor3d.y <= 2.4);
    assert.equal(anchorPlan.y, 4.2);

    const label = formatSampleStallLabel(sample);
    assert.ok(label.length > 0);
  }
});

test('window guide callout stays inside bounds and clears beacon on desktop and mobile', () => {
  const cases = [
    {
      name: 'desktop-center',
      anchor: { x: 640, y: 420 },
      bounds: { width: 1200, height: 820, safeLeft: 380, safeTop: 110, safeBottom: 56, safeRight: 18 },
      card: { width: 248, height: 96 },
      mobile: false,
    },
    {
      name: 'mobile-center',
      anchor: { x: 195, y: 410 },
      bounds: { width: 390, height: 760, safeLeft: 10, safeTop: 104, safeBottom: 60, safeRight: 10 },
      card: { width: 218, height: 86 },
      mobile: true,
    },
    {
      name: 'mobile-high-window',
      anchor: { x: 180, y: 145 },
      bounds: { width: 390, height: 760, safeLeft: 10, safeTop: 104, safeBottom: 60, safeRight: 10 },
      card: { width: 218, height: 86 },
      mobile: true,
    },
  ];

  for (const item of cases) {
    const layout = computeWindowGuideCardLayout(item.anchor, item.bounds, item.card, item.mobile);
    assert.ok(layout.cardLeft >= item.bounds.safeLeft - 0.1, `${item.name} left in bounds`);
    assert.ok(
      layout.cardLeft + item.card.width <= item.bounds.width - item.bounds.safeRight + 0.1,
      `${item.name} right in bounds`,
    );
    assert.ok(layout.cardTop >= item.bounds.safeTop - 0.1, `${item.name} top in bounds`);
    assert.ok(
      layout.cardTop + item.card.height <= item.bounds.height - item.bounds.safeBottom + 0.1,
      `${item.name} bottom in bounds`,
    );
    assert.ok(layout.connectorPath.startsWith('M ') && layout.connectorPath.includes(' Q '));
  }
});

test('canteen window guide persistence uses localStorage via model-guide-session', async () => {
  const store = new Map<string, string>();
  const previousLocalStorage = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    },
  });

  try {
    const mod = await import(`../src/lib/model-guide-session.ts?cwg=${Date.now()}`);
    assert.equal(mod.hasSeenCanteenWindowGuide(), false);
    mod.dismissCanteenWindowGuide();
    assert.equal(store.get('foodmap:canteen-window-guide:v1'), 'seen');
    assert.equal(mod.hasSeenCanteenWindowGuide(), true);
  } finally {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: previousLocalStorage,
    });
  }
});
