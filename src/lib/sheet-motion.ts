export type DragSample = { position: number; time: number };

export const DETAIL_SHEET_MIN_HEIGHT = 96;
export const DETAIL_SHEET_DEFAULT_RATIO = 0.72;
export const DETAIL_SHEET_EXPANDED_PROGRESS = 0.04;
export const DETAIL_SHEET_COVERS_HEADER_PROGRESS = 0.14;

export function clampSheetProgress(value: number) {
  return Math.max(0, Math.min(1, value));
}

/** Exact constant-deceleration easing matching `duration = 2 * distance / velocity`. */
export function easeOutDecelerate(t: number) {
  const u = Math.max(0, Math.min(1, t));
  return 1 - (1 - u) * (1 - u);
}

/** Compute mobile docked detail sheet vertical travel and initial progress. */
export function detailSheetMetrics(viewportHeight: number, collapsedHeight?: number) {
  const fullHeight = Math.max(240, Math.round(viewportHeight));
  const minHeight = collapsedHeight === undefined
    ? Math.min(DETAIL_SHEET_MIN_HEIGHT, Math.round(fullHeight * 0.3))
    : Math.min(collapsedHeight, fullHeight - 1);
  const defaultHeight = Math.max(minHeight, Math.round(fullHeight * DETAIL_SHEET_DEFAULT_RATIO));
  const travel = Math.max(1, fullHeight - minHeight);
  const defaultProgress = clampSheetProgress((fullHeight - defaultHeight) / travel);
  return { fullHeight, minHeight, defaultHeight, travel, defaultProgress };
}

export function detailSheetMaxGlide(travel: number) {
  return Math.min(180, Math.max(100, Math.round(travel * 0.28)));
}

/** Project a short, decelerating glide in the last direction of the finger. */
export function sheetRelease(
  samples: DragSample[],
  release: DragSample,
  progress: number,
  travel: number,
  maxDistance = 100,
) {
  const stopped = { progress, duration: 0 };
  const last = samples.at(-1);
  if (!last || travel <= 0 || release.time - last.time > 80) return stopped;
  const first = samples.find((sample) => release.time - sample.time <= 100);
  if (!first || release.time - first.time < 8) return stopped;
  const velocity = Math.max(
    -1.2,
    Math.min(1.2, (release.position - first.position) / (release.time - first.time)),
  );
  if (Math.abs(velocity) < 0.12) return stopped;
  const distance = Math.sign(velocity) * Math.min(maxDistance, velocity ** 2 / (2 * 0.004));
  const target = clampSheetProgress(progress + distance / travel);
  const actualDistance = Math.abs(target - progress) * travel;
  if (actualDistance < 3) return stopped;
  return {
    progress: target,
    duration: Math.round(Math.max(80, Math.min(300, (2 * actualDistance) / Math.abs(velocity)))),
  };
}
