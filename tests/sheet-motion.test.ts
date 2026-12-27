import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detailSheetMaxGlide,
  detailSheetMetrics,
  easeOutCubic,
  easeOutDecelerate,
  mobileSidebarOffset,
  mobileSidebarPeekProgress,
  settleSidebarProgress,
  sheetRelease,
} from '../src/lib/sheet-motion';

test('quick sheet releases glide in the finger direction with bounded distance', () => {
  for (const direction of [-1, 1]) {
    const result = sheetRelease(
      [
        { position: 200, time: 0 },
        { position: 200 + direction * 60, time: 50 },
      ],
      { position: 200 + direction * 72, time: 60 },
      0.5,
      400,
    );
    assert((result.progress - 0.5) * direction > 0);
    assert(Math.abs(result.progress - 0.5) * 400 <= 100);
    assert(result.duration > 0 && result.duration <= 300);
  }
});

test('slow releases and holding the handle still preserve the chosen height', () => {
  assert.equal(
    sheetRelease([{ position: 200, time: 0 }], { position: 205, time: 60 }, 0.4, 400).progress,
    0.4,
  );
  assert.equal(
    sheetRelease(
      [
        { position: 200, time: 0 },
        { position: 260, time: 50 },
      ],
      { position: 260, time: 180 },
      0.4,
      400,
    ).duration,
    0,
  );
});

test('sheet momentum stops at both limits and follows a recent direction reversal', () => {
  for (const direction of [-1, 1]) {
    const result = sheetRelease(
      [{ position: 200, time: 0 }],
      { position: 200 + direction * 60, time: 60 },
      direction < 0 ? 0.02 : 0.98,
      400,
    );
    assert.equal(result.progress, direction < 0 ? 0 : 1);
  }
  const reversed = sheetRelease(
    [
      { position: 400, time: 0 },
      { position: 200, time: 100 },
      { position: 230, time: 160 },
    ],
    { position: 240, time: 180 },
    0.5,
    400,
  );
  assert(reversed.progress > 0.5);
});

test('mobile detail sheet metrics, deceleration easing, and proportional glide behave smoothly', () => {
  const metrics = detailSheetMetrics(844);
  assert.equal(metrics.fullHeight, 844);
  assert.equal(metrics.minHeight, 96);
  assert.equal(metrics.defaultHeight, Math.round(844 * 0.72));
  assert.equal(metrics.travel, 844 - 96);
  assert(metrics.defaultProgress > 0.25 && metrics.defaultProgress < 0.4);

  assert.equal(easeOutDecelerate(0), 0);
  assert.equal(easeOutDecelerate(0.5), 0.75);
  assert.equal(easeOutDecelerate(1), 1);

  const maxGlide = detailSheetMaxGlide(metrics.travel);
  assert(maxGlide > 100 && maxGlide <= 180);
  const glide = sheetRelease(
    [
      { position: 400, time: 0 },
      { position: 320, time: 50 },
    ],
    { position: 290, time: 60 },
    metrics.defaultProgress,
    metrics.travel,
    maxGlide,
  );
  assert(glide.progress < metrics.defaultProgress);
  assert(glide.duration >= 80 && glide.duration <= 300);
});

test('mobile sidebar sheet helpers snap near-boundary stops, preserve partial positions, and round GPU offsets', () => {
  assert.equal(settleSidebarProgress(-0.1), 0);
  assert.equal(settleSidebarProgress(0.004), 0);
  assert.equal(settleSidebarProgress(0.42), 0.42);
  assert.equal(settleSidebarProgress(0.996), 1);
  assert.equal(settleSidebarProgress(1.2), 1);

  assert.equal(mobileSidebarOffset(0, 400), 0);
  assert.equal(mobileSidebarOffset(0.5, 400), 200);
  assert.equal(mobileSidebarOffset(1, 400), 400);
  assert.equal(mobileSidebarOffset(0.3333, 400), 133.5);
  assert.equal(mobileSidebarOffset(-0.5, 400), 0);

  assert.equal(easeOutCubic(0), 0);
  assert.equal(easeOutCubic(0.5), 0.875);
  assert.equal(easeOutCubic(1), 1);

  // Mobile search-peek progress computes exact fraction between collapsed and expanded heights.
  const peek = mobileSidebarPeekProgress(428, 128, 28);
  assert.equal(peek, 0.75);
  assert.equal(mobileSidebarPeekProgress(428, 28, 28), 1);
  assert.equal(mobileSidebarPeekProgress(428, 428, 28), 0);
  assert.equal(mobileSidebarPeekProgress(428, 600, 28), 0);
});
