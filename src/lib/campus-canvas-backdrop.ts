import type { Bounds } from './basemap-loading';
import type { MapTransform } from './campus-basemap';

export const CAMPUS_MAP_CSS_VARS = [
  '--map-ground',
  '--map-developed',
  '--map-forest',
  '--map-grass',
  '--map-park',
  '--map-sport',
  '--map-outer-land',
  '--map-outer-forest',
  '--map-outer-developed',
  '--map-water',
  '--map-outer-water',
  '--map-water-edge',
  '--map-road',
  '--map-road-edge',
  '--map-path',
  '--map-outer-road',
  '--map-outer-road-edge',
  '--map-outer-path',
  '--map-building',
  '--map-building-edge',
  '--map-outer-building',
  '--map-outer-building-edge',
  '--map-shadow',
  '--map-canopy',
  '--map-canopy-light',
  '--map-pitch',
  '--map-tennis',
  '--map-court',
  '--map-track',
  '--map-court-line',
  '--map-track-line',
] as const;

export type NightLightLayer = {
  x: number;
  y: number;
  width: number;
  height: number;
  href: string;
};

/** Read resolved --map-* custom properties from the map container for standalone SVG rasterization. */
export function readCampusMapCssVars(host: Element): Record<string, string> {
  const styles = getComputedStyle(host);
  const resolved: Record<string, string> = {};
  for (const name of CAMPUS_MAP_CSS_VARS) {
    const value = styles.getPropertyValue(name).trim();
    if (value) resolved[name] = value;
  }
  return resolved;
}

/** Build a self-contained SVG document matching the live static campus layers. */
export function buildCampusBackdropSvg({
  width,
  height,
  defsMarkup,
  staticWorldMarkup,
  transform,
  activeBounds,
  cssVars,
  nightMode,
}: {
  width: number;
  height: number;
  defsMarkup: string;
  staticWorldMarkup: string;
  transform: MapTransform;
  activeBounds: Bounds | null;
  cssVars: Record<string, string>;
  nightMode: boolean;
}) {
  const varDecls = Object.entries(cssVars)
    .map(([name, value]) => `${name}:${value};`)
    .join('');
  const extraRules =
    '.geo-court-markings>*{vector-effect:non-scaling-stroke;stroke-width:0.55px;}' +
    (nightMode ? "[data-landmark='radio-telescope']{opacity:0.6;}" : '');
  const clipAttr = activeBounds ? ' clip-path="url(#geo-active-coverage)"' : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<style>:root{${varDecls}}${extraRules}</style>` +
    `<defs>${defsMarkup}</defs>` +
    `<g transform="translate(${transform.x} ${transform.y}) scale(${transform.scale})"${clipAttr}>` +
    staticWorldMarkup +
    `</g></svg>`
  );
}

const decodedImageCache = new Map<string, Promise<HTMLImageElement>>();

function loadDecodedImage(src: string, cacheable = false): Promise<HTMLImageElement> {
  if (cacheable) {
    const existing = decodedImageCache.get(src);
    if (existing) return existing;
  }
  const promise = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(
          () => resolve(img),
          () => resolve(img),
        );
      } else {
        resolve(img);
      }
    };
    img.onerror = () => reject(new Error('failed to decode campus backdrop image'));
    img.src = src;
  });
  if (cacheable) {
    // Keep cache bounded (day/night/map updates) and evict failures.
    if (decodedImageCache.size > 4) {
      const oldest = decodedImageCache.keys().next().value;
      if (oldest) decodedImageCache.delete(oldest);
    }
    decodedImageCache.set(src, promise);
    promise.catch(() => {
      if (decodedImageCache.get(src) === promise) decodedImageCache.delete(src);
    });
  }
  return promise;
}

/** Rasterize static campus vector layers + optional night lights onto a DPR-matched canvas. */
export async function renderCampusBackdropCanvas({
  canvas,
  width,
  height,
  dpr,
  svgMarkup,
  transform,
  activeBounds,
  nightLights,
  isCancelled,
}: {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  dpr: number;
  svgMarkup: string;
  transform: MapTransform;
  activeBounds: Bounds | null;
  nightLights: NightLightLayer | null;
  isCancelled: () => boolean;
}): Promise<boolean> {
  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);
  try {
    const [baseImg, nightImg] = await Promise.all([
      loadDecodedImage(blobUrl, false),
      nightLights ? loadDecodedImage(nightLights.href, true) : Promise.resolve(null),
    ]);
    if (isCancelled()) return false;

    const pixelWidth = Math.max(1, Math.round(width * dpr));
    const pixelHeight = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pixelWidth, pixelHeight);
    ctx.drawImage(baseImg, 0, 0, pixelWidth, pixelHeight);

    if (nightImg && nightLights) {
      ctx.save();
      ctx.scale(dpr, dpr);
      if (activeBounds) {
        ctx.beginPath();
        ctx.rect(
          activeBounds[0] * transform.scale + transform.x,
          activeBounds[1] * transform.scale + transform.y,
          (activeBounds[2] - activeBounds[0]) * transform.scale,
          (activeBounds[3] - activeBounds[1]) * transform.scale,
        );
        ctx.clip();
      }
      ctx.translate(transform.x, transform.y);
      ctx.scale(transform.scale, transform.scale);
      ctx.drawImage(
        nightImg,
        nightLights.x,
        nightLights.y,
        nightLights.width,
        nightLights.height,
      );
      ctx.restore();
    }
    return true;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}
