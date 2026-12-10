export type LoginGuideRect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

export type LoginGuideLayout = {
  cloud: {
    left: number;
    top: number;
    width: number;
    height: number;
  };
  plane: {
    x: number;
    y: number;
    angleDeg: number;
    scale: number;
  };
  targetRing: {
    left: number;
    top: number;
    width: number;
    height: number;
  };
  trailPath: string;
};

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const round = (value: number) => Math.round(value * 10) / 10;

/**
 * Computes responsive positions for the pastel cloud, looping dashed trail, and
 * paper airplane pointing at the header login button on both desktop and mobile.
 */
export function computeLoginGuideLayout(
  target: LoginGuideRect,
  viewport: { width: number; height: number },
): LoginGuideLayout {
  const mobile = viewport.width <= 700;
  const compact = viewport.width <= 380;

  const cloudWidth = compact ? 128 : mobile ? 142 : 228;
  const cloudHeight = compact ? 86 : mobile ? 95 : 150;
  const margin = mobile ? 12 : 20;

  // Aim at the lower-left / lower-center edge of the login pill button.
  const aimX = target.left + target.width * (mobile ? 0.28 : 0.32);
  const aimY = target.bottom + (mobile ? 4 : 6);

  // Stop the paper airplane slightly down-left of the target so its nose points cleanly at it.
  const planeOffsetX = compact ? 16 : mobile ? 20 : 28;
  const planeOffsetY = compact ? 11 : mobile ? 12 : 24;
  const planeX = clamp(aimX - planeOffsetX, margin + 32, viewport.width - margin - 14);
  const planeY = clamp(aimY + planeOffsetY, target.bottom + 12, viewport.height - margin - 32);

  // Place the cloud down-left from the paper plane, leaving generous room for the curly loop
  // while clearing both the top header and the right-hand compass rose.
  const horizontalGap = compact ? 38 : mobile ? 46 : 94;
  const verticalGap = compact ? 24 : mobile ? 28 : 44;

  const desiredCloudLeft = planeX - horizontalGap - cloudWidth;
  const maxCloudLeft = Math.max(margin, viewport.width - cloudWidth - margin);
  const cloudLeft = clamp(desiredCloudLeft, margin, maxCloudLeft);

  const desiredCloudTop = target.bottom + verticalGap;
  const maxCloudTop = Math.max(target.bottom + 16, viewport.height - cloudHeight - (mobile ? 56 : 36));
  const cloudTop = clamp(desiredCloudTop, target.bottom + 16, maxCloudTop);

  // Start the dashed trail near the cloud's upper-right puffy shoulder.
  const startX = cloudLeft + cloudWidth * 0.84;
  const startY = cloudTop + cloudHeight * 0.28;

  // Compute heading from plane center straight toward the login aim point.
  const headingRad = Math.atan2(aimY - planeY, aimX - planeX);
  const angleDeg = (headingRad * 180) / Math.PI;
  const planeScale = compact ? 0.66 : mobile ? 0.72 : 1.04;

  // End the dashed trail right behind the paper airplane's tail along its flight axis.
  const tailOffset = 18 * planeScale;
  const endX = planeX - Math.cos(headingRad) * tailOffset;
  const endY = planeY - Math.sin(headingRad) * tailOffset;

  // Build a smooth, scale-invariant cursive loop ('e'-shaped curl) in local chord coordinates.
  const dx = endX - startX;
  const dy = endY - startY;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;
  // Perpendicular pointing "up-left" above the rising chord.
  const nx = uy;
  const ny = -ux;

  const toWorld = (t: number, n: number): [number, number] => [
    round(startX + ux * t + nx * n),
    round(startY + uy * t + ny * n),
  ];

  const r = clamp(dist * 0.165, mobile ? 8 : 11, mobile ? 12.5 : 18);
  const cx = dist * 0.45;
  const cy = r * 1.02;
  const k = 0.5523 * r;

  const p0 = toWorld(0, 0);
  const c0a = toWorld(cx * 0.52, -0.32 * r);
  const c0b = toWorld(cx + r, cy - 0.65 * r);
  const pA = toWorld(cx + r, cy);

  const c1a = toWorld(cx + r, cy + k);
  const c1b = toWorld(cx + k, cy + r);
  const pB = toWorld(cx, cy + r);

  const c2a = toWorld(cx - k, cy + r);
  const c2b = toWorld(cx - r, cy + k);
  const pC = toWorld(cx - r, cy);

  const c3a = toWorld(cx - r, cy - k);
  const c3b = toWorld(cx - k, cy - r);
  const pD = toWorld(cx, cy - r);

  const c4a = toWorld(cx + 0.9 * r, cy - r);
  // Align final control point behind the plane's flight vector for a seamless tail entry.
  const approachLen = clamp(dist * 0.22, mobile ? 12 : 16, mobile ? 26 : 36);
  const c4b: [number, number] = [
    round(endX - Math.cos(headingRad) * approachLen),
    round(endY - Math.sin(headingRad) * approachLen),
  ];
  const pEnd: [number, number] = [round(endX), round(endY)];

  const trailPath = [
    `M ${p0[0]} ${p0[1]}`,
    `C ${c0a[0]} ${c0a[1]}, ${c0b[0]} ${c0b[1]}, ${pA[0]} ${pA[1]}`,
    `C ${c1a[0]} ${c1a[1]}, ${c1b[0]} ${c1b[1]}, ${pB[0]} ${pB[1]}`,
    `C ${c2a[0]} ${c2a[1]}, ${c2b[0]} ${c2b[1]}, ${pC[0]} ${pC[1]}`,
    `C ${c3a[0]} ${c3a[1]}, ${c3b[0]} ${c3b[1]}, ${pD[0]} ${pD[1]}`,
    `C ${c4a[0]} ${c4a[1]}, ${c4b[0]} ${c4b[1]}, ${pEnd[0]} ${pEnd[1]}`,
  ].join(' ');

  const ringPad = mobile ? 2.5 : 5;
  const ringLeft = clamp(target.left - ringPad, 2, Math.max(2, viewport.width - 2));
  const ringTop = clamp(target.top - ringPad, 2, Math.max(2, viewport.height - 2));
  const ringRight = clamp(target.right + ringPad, ringLeft + 8, viewport.width - 2);
  const ringBottom = clamp(target.bottom + ringPad, ringTop + 8, viewport.height - 2);

  return {
    cloud: {
      left: round(cloudLeft),
      top: round(cloudTop),
      width: cloudWidth,
      height: cloudHeight,
    },
    plane: {
      x: round(planeX),
      y: round(planeY),
      angleDeg: round(angleDeg),
      scale: planeScale,
    },
    targetRing: {
      left: round(ringLeft),
      top: round(ringTop),
      width: round(ringRight - ringLeft),
      height: round(ringBottom - ringTop),
    },
    trailPath,
  };
}
