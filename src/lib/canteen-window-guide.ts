import type { Stall } from '../domain';

/**
 * One hand-picked, camera-facing, representative sample window for each of the
 * ten modeled indoor canteens so the click-to-inspect guide always anchors cleanly
 * onto a real interactive stall in the default 3D view.
 */
export const CANTEEN_SAMPLE_STALL_IDS: Readonly<Record<string, string>> = {
  'v-456-f1': 'v-456-f1-chuanyu-w1', // 第四食堂 · 川渝风味
  'v-456-f2': 'v-456-f2-xiangji-bafang-w3', // 第五食堂 · 香積八方 · 8号窗口
  'v-456-f3': 'v-456-f3-difang-tese-w1', // 第六食堂 · 地方特色
  'v-891-f1': 'v-891-f1-paidang-w2', // 民族食堂 · 麻辣烫 · 4号窗口
  'v-891-f2': 'v-891-f2-zhu-shi-w2', // 第八食堂 · 吊梨汤 · 8号窗口
  'v-891-f3': 'v-891-f3-jimingtangbao-w1', // 第九食堂 · 雞鳴湯包
  'v-10-f1': 'v-10-f1-photo-6-w2', // 第十食堂 · 11号 · 学子特价套餐
  'v-10-f2': 'v-10-f2-window-5-w1', // 教工食堂 · 5号 · 面食／教工下饭菜
  'v-1112-f1': 'v-1112-f1-jiangnan-w1', // 第十一食堂 · 9号 · 减脂套餐
  'v-1112-f2': 'v-1112-f2-noodles-w4', // 第十二食堂 · 8号 · 法式焗面／瓦罐汤
};

export function pickCanteenSampleStall(
  floorId: string | undefined,
  stalls: readonly Stall[],
): Stall | undefined {
  if (!floorId || stalls.length === 0) return undefined;
  const preferredId = CANTEEN_SAMPLE_STALL_IDS[floorId];
  if (preferredId) {
    const matched = stalls.find((stall) => stall.id === preferredId);
    if (matched) return matched;
  }
  const active = stalls.filter((stall) => !stall.name.includes('暂无售卖'));
  const pool = active.length > 0 ? active : stalls;
  return [...pool].sort(
    (a, b) => Math.hypot(a.position.x, a.position.z) - Math.hypot(b.position.x, b.position.z),
  )[0];
}

/** Produce a concise, appetizing label for the guide badge without generic filler words. */
export function formatSampleStallLabel(stall: Stall): string {
  const cleaned = stall.name
    .replace(/\s*·\s*(售餐窗口|左侧窗口|中间窗口|右侧窗口|侧面窗口)$/u, '')
    .trim();
  return cleaned || stall.name;
}

/** World-space anchor right on the front serving opening (3D) or counter top (plan). */
export function sampleStallAnchor3D(
  stall: Stall,
  facadeHeight = 3.75,
  mode: 'plan' | '3d' = '3d',
): { x: number; y: number; z: number } {
  const p = stall.position;
  const normalX = Math.sin(p.rotationY);
  const normalZ = Math.cos(p.rotationY);
  if (mode === 'plan') {
    return {
      x: p.x + normalX * 0.15,
      y: 4.2,
      z: p.z + normalZ * 0.15,
    };
  }
  return {
    x: p.x + normalX * (p.depth / 2 + 0.34),
    y: Math.min(Math.max(1.5, facadeHeight * 0.56), 2.35),
    z: p.z + normalZ * (p.depth / 2 + 0.34),
  };
}

export type WindowGuideBounds = {
  width: number;
  height: number;
  safeLeft: number;
  safeTop: number;
  safeBottom: number;
  safeRight: number;
};

export type WindowGuideCardLayout = {
  cardLeft: number;
  cardTop: number;
  connectorPath: string;
  sparkle: { x: number; y: number };
  placement: 'above' | 'below';
};

type Rect = { left: number; top: number; right: number; bottom: number };

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const round = (value: number) => Math.round(value * 10) / 10;

function overlapArea(a: Rect, b: Rect) {
  const w = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const h = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return w * h;
}

/**
 * Places the floating callout card cleanly near the projected 2D stall beacon
 * while clearing header overlays, compass, zoom tools, and the beacon itself.
 */
export function computeWindowGuideCardLayout(
  anchor: { x: number; y: number },
  bounds: WindowGuideBounds,
  card: { width: number; height: number },
  mobile: boolean,
  extraAvoidRects: readonly Rect[] = [],
): WindowGuideCardLayout {
  const minLeft = clamp(bounds.safeLeft, 10, Math.max(10, bounds.width - card.width - 10));
  const maxLeft = Math.max(minLeft, bounds.width - bounds.safeRight - card.width);
  const minTop = clamp(bounds.safeTop, 12, Math.max(12, bounds.height - card.height - 12));
  const maxTop = Math.max(minTop, bounds.height - bounds.safeBottom - card.height);

  const gapY = mobile ? 56 : 84;
  const gapX = mobile ? 20 : 40;

  const avoidRects: Rect[] = [
    // Keep the pulsing beacon clear so the user can see and click the stall directly.
    {
      left: anchor.x - 32,
      top: anchor.y - 32,
      right: anchor.x + 32,
      bottom: anchor.y + 32,
    },
    // Top-right compass area.
    {
      left: bounds.width - (mobile ? 116 : 168),
      top: 0,
      right: bounds.width,
      bottom: bounds.safeTop + (mobile ? 92 : 132),
    },
    // Right-edge map zoom/reset toolbar.
    {
      left: bounds.width - (mobile ? 56 : 76),
      top: bounds.height * 0.34,
      right: bounds.width,
      bottom: bounds.height * 0.74,
    },
    ...extraAvoidRects,
  ];

  // Prefer floating up-left above the roof when the stall sits right of center,
  // keeping clear of the top-right login cloud and zoom toolbar.
  const preferLeft = anchor.x > (bounds.safeLeft + bounds.width) * 0.48;

  const candidates: Array<{
    idealLeft: number;
    idealTop: number;
    placement: 'above' | 'below';
    bias: number;
  }> = [
    {
      idealLeft: anchor.x - gapX - card.width,
      idealTop: anchor.y - gapY - card.height,
      placement: 'above',
      bias: preferLeft ? 0 : 12,
    },
    {
      idealLeft: anchor.x + gapX,
      idealTop: anchor.y - gapY - card.height,
      placement: 'above',
      bias: preferLeft ? 12 : 0,
    },
    {
      idealLeft: anchor.x - card.width / 2,
      idealTop: anchor.y - gapY - card.height,
      placement: 'above',
      bias: 18,
    },
    {
      idealLeft: anchor.x - gapX - card.width,
      idealTop: anchor.y + gapY,
      placement: 'below',
      bias: 42,
    },
    {
      idealLeft: anchor.x + gapX,
      idealTop: anchor.y + gapY,
      placement: 'below',
      bias: 46,
    },
    {
      idealLeft: anchor.x - card.width / 2,
      idealTop: anchor.y + gapY,
      placement: 'below',
      bias: 54,
    },
  ];

  let best = {
    cardLeft: minLeft,
    cardTop: minTop,
    placement: 'above' as 'above' | 'below',
    score: Infinity,
  };

  for (const candidate of candidates) {
    const left = clamp(candidate.idealLeft, minLeft, maxLeft);
    const top = clamp(candidate.idealTop, minTop, maxTop);
    const rect: Rect = {
      left,
      top,
      right: left + card.width,
      bottom: top + card.height,
    };
    let penalty = candidate.bias;
    for (const avoid of avoidRects) {
      penalty += overlapArea(rect, avoid) * 4;
    }
    penalty += Math.hypot(left - candidate.idealLeft, top - candidate.idealTop) * 0.85;
    if (penalty < best.score) {
      best = { cardLeft: left, cardTop: top, placement: candidate.placement, score: penalty };
    }
  }

  // Anchor the dashed connector from the closest edge of the card to the beacon ring edge.
  const cardCenterX = best.cardLeft + card.width / 2;
  const cardCenterY = best.cardTop + card.height / 2;
  const cardBelow = cardCenterY > anchor.y;
  const startX = clamp(anchor.x + (cardCenterX - anchor.x) * 0.35, best.cardLeft + 22, best.cardLeft + card.width - 22);
  const startY = cardBelow ? best.cardTop : best.cardTop + card.height;

  const dx = anchor.x - startX;
  const dy = anchor.y - startY;
  const dist = Math.hypot(dx, dy) || 1;
  const beaconClearance = mobile ? 17 : 20;
  const endX = dist > beaconClearance + 4 ? anchor.x - (dx / dist) * beaconClearance : anchor.x;
  const endY = dist > beaconClearance + 4 ? anchor.y - (dy / dist) * beaconClearance : anchor.y;

  // Bow gently outward for a hand-drawn curved leader line matching LoginGuide's aesthetic.
  const midX = (startX + endX) / 2;
  const midY = (startY + endY) / 2;
  const curveSign = cardCenterX >= anchor.x ? -1 : 1;
  const bow = clamp(dist * 0.22, 10, 26);
  const ctrlX = midX + (-dy / dist) * bow * curveSign;
  const ctrlY = midY + (dx / dist) * bow * curveSign;

  // Place a delicate sparkle accent near the curve's midpoint.
  const sparkleX = 0.25 * startX + 0.5 * ctrlX + 0.25 * endX + (-dy / dist) * 10 * curveSign;
  const sparkleY = 0.25 * startY + 0.5 * ctrlY + 0.25 * endY + (dx / dist) * 10 * curveSign;

  return {
    cardLeft: round(best.cardLeft),
    cardTop: round(best.cardTop),
    connectorPath: `M ${round(startX)} ${round(startY)} Q ${round(ctrlX)} ${round(ctrlY)} ${round(endX)} ${round(endY)}`,
    sparkle: { x: round(sparkleX), y: round(sparkleY) },
    placement: cardBelow ? 'below' : 'above',
  };
}
