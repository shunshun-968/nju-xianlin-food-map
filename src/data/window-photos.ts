import type { InterfaceTheme } from '../lib/use-interface-theme';
import { defaultNinanMealMode, ninanHutStall, type NinanMealMode } from './ninan-hut';
import { southGateCartStall } from './south-gate-cart';
import photoKeys from './window-photo-keys.json';

export const southGateCartPhotos: Record<InterfaceTheme, readonly string[]> = {
  day: [
    'windows/south-cart/day-01.webp',
    'windows/south-cart/day-02.webp',
    'windows/south-cart/day-03.webp',
  ],
  night: [
    'windows/south-cart/night-01.webp',
    'windows/south-cart/night-02.webp',
    'windows/south-cart/night-03.webp',
    'windows/south-cart/night-04.webp',
    'windows/south-cart/night-05.webp',
    'windows/south-cart/night-06.webp',
    'windows/south-cart/night-07.webp',
    'windows/south-cart/night-08.webp',
  ],
};

const ninanHutDayPhotos = [
  'windows/hut/hut-01.webp',
  'windows/hut/hut-02.webp',
  'windows/hut/hut-03.webp',
  'windows/hut/hut-04.webp',
];

export const ninanHutPhotos: Record<NinanMealMode, readonly string[]> = {
  breakfast: [
    'windows/hut/hut-breakfast-prices.webp',
    'windows/hut/hut-breakfast-menu.webp',
    ...ninanHutDayPhotos,
    'windows/hut/hut-05.webp',
  ],
  lunch: ['windows/hut/hut-05.webp', ...ninanHutDayPhotos],
  dinner: [
    'windows/hut/hut-dinner-10.webp',
    'windows/hut/hut-dinner-11.webp',
    'windows/hut/hut-dinner-12.webp',
    'windows/hut/hut-dinner-13.webp',
  ],
};

/**
 * Static mapping from stall ID to official/field-captured window photo keys
 * (relative to the `/media` base URL, e.g. `windows/c4/c4-01.webp`).
 *
 * Supports both:
 * - Multiple photos per stall (rendered as a swipeable/arrow carousel)
 * - Shared wide-shot photos across adjacent stalls in the same counter
 */
export const STALL_WINDOW_PHOTOS: Record<string, readonly string[]> = photoKeys;

export function getStallPhotoKeys(
  stallId: string,
  photoKey: string | null,
  photoKeys?: readonly string[],
  {
    theme = 'day',
    meal = defaultNinanMealMode(theme === 'night'),
  }: { theme?: InterfaceTheme; meal?: NinanMealMode } = {},
): string[] {
  const isNinanHut = stallId === ninanHutStall.id;
  if (isNinanHut && meal === 'dinner') return [...ninanHutPhotos.dinner];

  const seen = new Set<string>();
  const result: string[] = [];
  const add = (key: string | null | undefined) => {
    if (!key || seen.has(key)) return;
    seen.add(key);
    result.push(key);
  };
  if (isNinanHut) {
    for (const key of ninanHutPhotos[meal]) add(key);
  }
  if (photoKeys) {
    for (const key of photoKeys) add(key);
  }
  if (!isNinanHut) {
    const mapped =
      stallId === southGateCartStall.id
        ? southGateCartPhotos[theme]
        : STALL_WINDOW_PHOTOS[stallId];
    if (mapped) {
      for (const key of mapped) add(key);
    }
  }
  add(photoKey);
  return result;
}
