import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeLoginGuideLayout } from '../src/lib/login-guide-layout';

test('desktop login guide places cloud down-left and points paper plane up-right at login button', () => {
  const target = { left: 1320, top: 24, right: 1404, bottom: 62, width: 84, height: 38 };
  const layout = computeLoginGuideLayout(target, { width: 1440, height: 900 });

  assert.ok(layout.cloud.left >= 20);
  assert.ok(layout.cloud.left + layout.cloud.width < layout.plane.x);
  assert.ok(layout.cloud.top > target.bottom);
  assert.ok(layout.plane.x < target.left + target.width * 0.5);
  assert.ok(layout.plane.y > target.bottom);
  assert.ok(layout.plane.angleDeg < 0 && layout.plane.angleDeg > -90);
  assert.ok(layout.trailPath.startsWith('M '));
  assert.equal(layout.trailPath.split('C ').length - 1, 5);
});

test('mobile login guide stays cleanly inside 390px and 320px viewports and scales down compactly', () => {
  const desktop = computeLoginGuideLayout(
    { left: 1320, top: 24, right: 1404, bottom: 62, width: 84, height: 38 },
    { width: 1440, height: 900 },
  );
  for (const width of [390, 320]) {
    const target = {
      left: width - 74,
      top: 16,
      right: width - 18,
      bottom: 60,
      width: 56,
      height: 44,
    };
    const layout = computeLoginGuideLayout(target, { width, height: 740 });

    assert.ok(layout.cloud.left >= 12, `cloud left within viewport at ${width}px`);
    assert.ok(
      layout.cloud.left + layout.cloud.width <= width - 12,
      `cloud right within viewport at ${width}px`,
    );
    assert.ok(layout.cloud.top > target.bottom, `cloud clears header at ${width}px`);
    assert.ok(layout.plane.angleDeg < 0 && layout.plane.angleDeg > -90);
    assert.ok(
      layout.cloud.width <= 145 && layout.cloud.width < desktop.cloud.width * 0.7,
      `mobile cloud scaled down cleanly at ${width}px`,
    );
    assert.ok(
      layout.plane.scale < desktop.plane.scale * 0.75,
      `mobile paper plane scaled down cleanly at ${width}px`,
    );
  }
});

test('guide persistence uses localStorage across model and login guides', async () => {
  const store = new Map<string, string>();
  const previousLocalStorage = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  });

  try {
    const mod = await import(`../src/lib/model-guide-session.ts?case=${Date.now()}`);
    assert.equal(mod.hasSeenLoginGuide(), false);
    assert.equal(mod.hasSeenModelGuide('mouse'), false);
    assert.equal(mod.hasSeenModelGuide('touch'), false);

    mod.dismissLoginGuide();
    mod.dismissModelGuide('mouse');
    mod.dismissModelGuide('touch');

    assert.equal(store.get('foodmap:login-guide:v1'), 'seen');
    assert.equal(store.get('foodmap:model-guide:v1:mouse'), 'seen');
    assert.equal(store.get('foodmap:model-guide:v1:touch'), 'seen');
    assert.equal(mod.hasSeenLoginGuide(), true);
    assert.equal(mod.hasSeenModelGuide('mouse'), true);
    assert.equal(mod.hasSeenModelGuide('touch'), true);

    // Fresh module reload reads persisted localStorage state.
    const reloaded = await import(`../src/lib/model-guide-session.ts?reload=${Date.now()}`);
    assert.equal(reloaded.hasSeenLoginGuide(), true);
    assert.equal(reloaded.hasSeenModelGuide('mouse'), true);
    assert.equal(reloaded.hasSeenModelGuide('touch'), true);
  } finally {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: previousLocalStorage,
    });
  }
});
