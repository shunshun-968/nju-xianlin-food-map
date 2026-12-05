import photoKeys from './window-photo-keys.json';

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
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const add = (key: string | null | undefined) => {
    if (!key || seen.has(key)) return;
    seen.add(key);
    result.push(key);
  };
  if (photoKeys) {
    for (const key of photoKeys) add(key);
  }
  const mapped = STALL_WINDOW_PHOTOS[stallId];
  if (mapped) {
    for (const key of mapped) add(key);
  }
  add(photoKey);
  return result;
}
