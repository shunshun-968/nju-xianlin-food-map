import type { Catalog, Floor, Stall, Venue } from '../domain';
import foodIndex from '../data/window-food-index.json';
import photoKeysMap from '../data/window-photo-keys.json';
import { ninanHutStall } from '../data/ninan-hut';
import { southGateCartStall } from '../data/south-gate-cart';
import { ninanHutPhotos, southGateCartPhotos } from '../data/window-photos';

export type FoodMatchSource = 'food' | 'window' | 'canteen' | 'venue';

export type FoodSearchResult = {
  id: string;
  stallId: string;
  floorId: string;
  venueId: string;
  canteenName: string;
  buildingName: string | null;
  windowName: string;
  matchedFoods: string[];
  matchedSource: FoodMatchSource;
  score: number;
  venueKind: Venue['kind'];
};

export type FoodSearchResponse = {
  query: string;
  results: FoodSearchResult[];
  matchedVenueIds: Set<string>;
  matchedFloorIds: Set<string>;
  matchedVenues: Venue[];
};

const PHOTOS: Record<string, readonly string[]> = foodIndex.photos;
const EXCLUDED_CONTAINED_PHOTOS: Record<string, readonly string[]> =
  foodIndex.excludedContainedPhotos;
const STALL_FOOD_OVERRIDES: Record<string, readonly string[]> = foodIndex.stallFoodOverrides;
const STATIC_PHOTO_KEYS: Record<string, readonly string[]> = photoKeysMap;

const STANDALONE_VENUE_IDS = new Set(['v-hut', 'v-south', 'v-yifu']);

const FOOD_SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ['西红柿', '番茄'],
  ['水饺', '饺子'],
  ['馄饨', '抄手', '云吞'],
  ['红薯', '山芋', '地瓜'],
  ['凤爪', '鸡爪'],
  ['汉堡', '汉堡包'],
  ['披萨', '比萨', 'pizza'],
  ['烤串', '烧烤', '炸串'],
  ['盖饭', '盖浇饭'],
  ['土豆', '洋芋'],
  ['米线', '米粉'],
];

const CANTEEN_NUMBER_ALIASES: ReadonlyArray<[RegExp, string]> = [
  [/第?12食堂|十二食堂/g, '第十二食堂'],
  [/第?11食堂|十一食堂/g, '第十一食堂'],
  [/第?10食堂|十食堂/g, '第十食堂'],
  [/第?9食堂|九食堂/g, '第九食堂'],
  [/第?8食堂|八食堂/g, '第八食堂'],
  [/第?6食堂|六食堂/g, '第六食堂'],
  [/第?5食堂|五食堂/g, '第五食堂'],
  [/第?4食堂|四食堂/g, '第四食堂'],
  [/456食堂?/g, '四五六食堂'],
  [/89食堂?/g, '八九食堂'],
  [/1112食堂?/g, '十一十二食堂'],
  [/教工餐厅/g, '教工食堂'],
];

const GENERIC_WINDOW_SUFFIX = /\s*·\s*(?:售餐窗口|左侧窗口|中间窗口|右侧窗口)$/;

export function normalizeSearchText(raw: string): string {
  let out = raw
    .trim()
    .toLowerCase()
    .replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ')
    .replace(/\s+/g, ' ');
  for (const [pattern, replacement] of CANTEEN_NUMBER_ALIASES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function compactText(text: string): string {
  return normalizeSearchText(text).replace(/[\s·•\-—_/／()（）【】[\],，、.。:+＋]+/g, '');
}

function tokenizeQuery(normalizedQuery: string): string[] {
  return normalizedQuery
    .split(/[\s,，、/+＋]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function expandTokenVariants(token: string): Array<{ term: string; weight: number }> {
  const compact = compactText(token);
  if (!compact) return [];
  const results: Array<{ term: string; weight: number }> = [{ term: compact, weight: 1 }];
  const seen = new Set<string>([compact]);
  for (const group of FOOD_SYNONYM_GROUPS) {
    for (const word of group) {
      if (compact.includes(word)) {
        for (const alt of group) {
          if (alt === word) continue;
          const replaced = compact.replace(word, alt);
          if (!seen.has(replaced)) {
            seen.add(replaced);
            results.push({ term: replaced, weight: 0.88 });
          }
        }
      }
    }
  }
  return results;
}

/** Collect all non-contained photo keys belonging to a stall (including multi-period photos). */
export function getEffectiveStallPhotoKeys(
  stallId: string,
  extraPhotoKey?: string | null,
  extraPhotoKeys?: readonly string[],
): string[] {
  const excluded = new Set(EXCLUDED_CONTAINED_PHOTOS[stallId] ?? []);
  const rawKeys: string[] = [];
  if (stallId === ninanHutStall.id) {
    rawKeys.push(
      ...ninanHutPhotos.breakfast,
      ...ninanHutPhotos.lunch,
      ...ninanHutPhotos.dinner,
    );
  } else if (stallId === southGateCartStall.id) {
    rawKeys.push(...southGateCartPhotos.day, ...southGateCartPhotos.night);
  } else if (STATIC_PHOTO_KEYS[stallId]) {
    rawKeys.push(...STATIC_PHOTO_KEYS[stallId]);
  }
  if (extraPhotoKeys) rawKeys.push(...extraPhotoKeys);
  if (extraPhotoKey) rawKeys.push(extraPhotoKey);

  const seen = new Set<string>();
  const kept: string[] = [];
  for (const key of rawKeys) {
    if (!key || seen.has(key) || excluded.has(key)) continue;
    seen.add(key);
    kept.push(key);
  }
  return kept;
}

/** Return deduplicated food/menu items extracted from a stall's non-contained photos + live dishes. */
export function getStallExtractedFoods(
  stallId: string,
  stall?: Pick<Stall, 'photoKey' | 'photoKeys' | 'dishes'>,
): string[] {
  const items: string[] = [];
  const seen = new Set<string>();
  const add = (value: string | null | undefined) => {
    const trimmed = value?.trim();
    if (!trimmed) return;
    const key = compactText(trimmed);
    if (!key || seen.has(key)) return;
    seen.add(key);
    items.push(trimmed);
  };

  if (Object.hasOwn(STALL_FOOD_OVERRIDES, stallId)) {
    for (const item of STALL_FOOD_OVERRIDES[stallId]) add(item);
  } else {
    const keys = getEffectiveStallPhotoKeys(stallId, stall?.photoKey, stall?.photoKeys);
    for (const key of keys) {
      const extracted = PHOTOS[key];
      if (extracted) {
        for (const item of extracted) add(item);
      }
    }
  }

  if (stall?.dishes?.length) {
    for (const dish of stall.dishes) add(dish.name);
  }

  return items;
}

function subsequenceScore(query: string, target: string): number {
  if (query.length < 2 || query.length > target.length) return 0;
  let qi = 0;
  let first = -1;
  let last = -1;
  for (let ti = 0; ti < target.length && qi < query.length; ti++) {
    if (target[ti] === query[qi]) {
      if (first === -1) first = ti;
      last = ti;
      qi++;
    }
  }
  if (qi !== query.length) return 0;
  const span = last - first + 1;
  const tightness = query.length / span;
  const coverage = query.length / target.length;
  return 50 + tightness * 18 + coverage * 12;
}

function charOverlapScore(query: string, target: string): number {
  const chars = [...new Set([...query].filter((ch) => /[\u4e00-\u9fff]/.test(ch)))];
  if (chars.length < 3) return 0;
  let matched = 0;
  for (const ch of chars) {
    if (target.includes(ch)) matched++;
  }
  const ratio = matched / chars.length;
  if (ratio < 0.75) return 0;
  return 38 + ratio * 16 + Math.min(8, (matched / Math.max(1, target.length)) * 12);
}

function scoreSingleText(term: string, targetRaw: string, base: { exact: number; prefix: number; contains: number }): number {
  const target = compactText(targetRaw);
  if (!term || !target) return 0;
  if (target === term) return base.exact;
  if (target.startsWith(term)) {
    return base.prefix + 18 * (term.length / target.length);
  }
  const idx = target.indexOf(term);
  if (idx >= 0) {
    const positionBonus = Math.max(0, 6 - idx * 0.8);
    return base.contains + 18 * (term.length / target.length) + positionBonus;
  }
  const sub = subsequenceScore(term, target);
  if (sub > 0) return sub * (base.contains / 84);
  const overlap = charOverlapScore(term, target);
  if (overlap > 0) return overlap * (base.contains / 84);
  return 0;
}

function bestVariantScore(
  variants: Array<{ term: string; weight: number }>,
  targetRaw: string,
  base: { exact: number; prefix: number; contains: number },
): number {
  let best = 0;
  for (const { term, weight } of variants) {
    const s = scoreSingleText(term, targetRaw, base) * weight;
    if (s > best) best = s;
  }
  return best;
}

function displayCanteenName(venue: Venue, floor: Floor): { canteenName: string; buildingName: string | null } {
  if (STANDALONE_VENUE_IDS.has(venue.id)) {
    return { canteenName: venue.name, buildingName: null };
  }
  return {
    canteenName: floor.name,
    buildingName: floor.name === venue.name ? null : venue.name,
  };
}

function cleanWindowDisplayName(stallName: string): string {
  return stallName.replace(GENERIC_WINDOW_SUFFIX, '').trim() || stallName;
}

function stallCollapseKey(stall: Stall, foods: readonly string[]): string | null {
  if (!GENERIC_WINDOW_SUFFIX.test(stall.name)) return null;
  const shopBase = cleanWindowDisplayName(stall.name);
  return `${stall.floorId}::${shopBase}::${foods.join('|')}`;
}

export function searchFoodCatalog(
  catalog: Catalog,
  rawQuery: string,
  options: { filter?: string; venueId?: string; limit?: number } = {},
): FoodSearchResponse {
  const normalizedQuery = normalizeSearchText(rawQuery);
  const tokens = tokenizeQuery(normalizedQuery);
  const empty: FoodSearchResponse = {
    query: normalizedQuery,
    results: [],
    matchedVenueIds: new Set(),
    matchedFloorIds: new Set(),
    matchedVenues: [],
  };
  if (!tokens.length) return empty;

  const filter = options.filter ?? 'all';
  const scopeVenueId = options.venueId;
  const venuesById = new Map(catalog.venues.map((v, index) => [v.id, { venue: v, order: index }]));
  const floorsById = new Map(catalog.floors.map((f) => [f.id, f]));

  const tokenVariants = tokens.map(expandTokenVariants);
  const fullPhraseVariants = tokens.length > 1 ? expandTokenVariants(normalizedQuery) : tokenVariants[0];

  const matchedVenues: Venue[] = [];
  for (const venue of catalog.venues) {
    if (filter !== 'all' && venue.kind !== filter) continue;
    if (scopeVenueId && venue.id !== scopeVenueId) continue;
    const venueScore = bestVariantScore(fullPhraseVariants, venue.name, {
      exact: 120,
      prefix: 96,
      contains: 80,
    });
    const floorHit = catalog.floors.some(
      (f) =>
        f.venueId === venue.id &&
        bestVariantScore(fullPhraseVariants, f.name, { exact: 120, prefix: 96, contains: 80 }) >= 75,
    );
    if (venueScore >= 72 || floorHit) {
      matchedVenues.push(venue);
    }
  }

  const rawCandidates: Array<FoodSearchResult & { collapseKey: string | null; tieOrder: number }> = [];

  catalog.stalls.forEach((stall, stallOrder) => {
    const floor = floorsById.get(stall.floorId);
    if (!floor) return;
    const venueEntry = venuesById.get(floor.venueId);
    if (!venueEntry) return;
    const { venue } = venueEntry;

    if (filter !== 'all' && venue.kind !== filter) return;
    if (scopeVenueId && venue.id !== scopeVenueId) return;

    const foods = getStallExtractedFoods(stall.id, stall);
    const { canteenName, buildingName } = displayCanteenName(venue, floor);
    const windowName = cleanWindowDisplayName(stall.name);

    // Track best score per token across all fields; all tokens must match.
    let totalScore = 0;
    let primarySource: FoodMatchSource = 'venue';
    let highestTokenScore = 0;
    const foodScores = new Map<string, number>();

    for (const variants of tokenVariants) {
      let bestTokenScore = 0;
      let tokenSource: FoodMatchSource = 'venue';

      // 1. Extracted food items & dishes
      let bestFoodForToken = 0;
      for (const food of foods) {
        const s = bestVariantScore(variants, food, { exact: 132, prefix: 104, contains: 86 });
        if (s > 0) {
          foodScores.set(food, Math.max(foodScores.get(food) ?? 0, s));
          if (s > bestFoodForToken) bestFoodForToken = s;
        }
      }
      if (bestFoodForToken > bestTokenScore) {
        bestTokenScore = bestFoodForToken;
        tokenSource = 'food';
      }

      // 2. Window / stall name & category / offering / tags
      const nameScore = bestVariantScore(variants, stall.name, {
        exact: 126,
        prefix: 100,
        contains: 84,
      });
      if (nameScore > bestTokenScore) {
        bestTokenScore = nameScore;
        tokenSource = 'window';
      }

      const categoryScore = bestVariantScore(variants, stall.category, {
        exact: 96,
        prefix: 82,
        contains: 72,
      });
      if (categoryScore > bestTokenScore) {
        bestTokenScore = categoryScore;
        tokenSource = 'window';
      }

      if (stall.offering) {
        const offeringScore = bestVariantScore(variants, stall.offering, {
          exact: 92,
          prefix: 80,
          contains: 70,
        });
        if (offeringScore > bestTokenScore) {
          bestTokenScore = offeringScore;
          tokenSource = 'food';
        }
      }

      if (stall.tags?.length) {
        for (const tag of stall.tags) {
          const tagScore = bestVariantScore(variants, tag, { exact: 88, prefix: 76, contains: 66 });
          if (tagScore > bestTokenScore) {
            bestTokenScore = tagScore;
            tokenSource = 'food';
          }
        }
      }

      // 3. Canteen (floor) name & building (venue) name
      const floorScore = bestVariantScore(variants, floor.name, {
        exact: 96,
        prefix: 84,
        contains: 70,
      });
      if (floorScore > bestTokenScore) {
        bestTokenScore = floorScore;
        tokenSource = 'canteen';
      }

      const venueScore = bestVariantScore(variants, venue.name, {
        exact: 88,
        prefix: 76,
        contains: 64,
      });
      if (venueScore > bestTokenScore) {
        bestTokenScore = venueScore;
        tokenSource = 'venue';
      }

      if (bestTokenScore <= 0) {
        return; // This token didn't match anywhere on this stall
      }

      totalScore += bestTokenScore;
      if (bestTokenScore > highestTokenScore) {
        highestTokenScore = bestTokenScore;
        primarySource = tokenSource;
      }
    }

    // Bonus for full-phrase continuous match on multi-token queries
    if (tokens.length > 1) {
      let phraseBonus = 0;
      for (const food of foods) {
        const ps = bestVariantScore(fullPhraseVariants, food, {
          exact: 42,
          prefix: 32,
          contains: 24,
        });
        if (ps > phraseBonus) phraseBonus = ps;
      }
      const namePhrase = bestVariantScore(fullPhraseVariants, stall.name, {
        exact: 38,
        prefix: 28,
        contains: 20,
      });
      totalScore += Math.max(phraseBonus, namePhrase);
    }

    // Specialty breadth bonus: a stall with several dishes matching the query ranks higher
    const matchedFoodList = [...foodScores.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)
      .map(([name]) => name);

    if (matchedFoodList.length > 0) {
      totalScore += Math.min(16, Math.log2(matchedFoodList.length + 1) * 5);
    }

    // Prefer stalls that actually sell items over placeholder "暂无售卖" windows
    if (stall.name.includes('暂无售卖')) {
      totalScore *= 0.25;
    }

    rawCandidates.push({
      id: stall.id,
      stallId: stall.id,
      floorId: floor.id,
      venueId: venue.id,
      canteenName,
      buildingName,
      windowName,
      matchedFoods: matchedFoodList.slice(0, 4),
      matchedSource: matchedFoodList.length > 0 ? 'food' : primarySource,
      score: Math.round(totalScore * 100) / 100,
      venueKind: venue.kind,
      collapseKey: stallCollapseKey(stall, foods),
      tieOrder: venueEntry.order * 10000 + floor.level * 1000 + stallOrder,
    });
  });

  // Sort by relevance score descending, then stable catalog order
  rawCandidates.sort((a, b) => b.score - a.score || a.tieOrder - b.tieOrder);

  // Collapse identical twin windows on the same counter/floor (e.g. c4 -w1/-w2, c6 left/right)
  const seenCollapse = new Set<string>();
  const deduped: FoodSearchResult[] = [];
  for (const item of rawCandidates) {
    if (item.collapseKey) {
      if (seenCollapse.has(item.collapseKey)) continue;
      seenCollapse.add(item.collapseKey);
    }
    const { collapseKey: _c, tieOrder: _t, ...result } = item;
    deduped.push(result);
  }

  const limit = options.limit ?? 60;
  const results = deduped.slice(0, limit);
  const matchedVenueIds = new Set<string>();
  const matchedFloorIds = new Set<string>();
  for (const r of deduped) {
    matchedVenueIds.add(r.venueId);
    matchedFloorIds.add(r.floorId);
  }
  for (const v of matchedVenues) {
    matchedVenueIds.add(v.id);
  }

  return {
    query: normalizedQuery,
    results,
    matchedVenueIds,
    matchedFloorIds,
    matchedVenues,
  };
}

/** Split text into highlighted and normal segments for safe React rendering. */
export function highlightTextParts(
  text: string,
  rawQuery: string,
): Array<{ text: string; match: boolean }> {
  const tokens = tokenizeQuery(normalizeSearchText(rawQuery));
  if (!tokens.length || !text) return [{ text, match: false }];

  const lower = text.toLowerCase();
  const mask = new Array<boolean>(text.length).fill(false);

  for (const token of tokens) {
    const variants = expandTokenVariants(token);
    let matchedToken = false;
    for (const { term } of variants) {
      let start = 0;
      while (term.length > 0 && start < lower.length) {
        const idx = lower.indexOf(term, start);
        if (idx === -1) break;
        matchedToken = true;
        for (let i = idx; i < idx + term.length; i++) mask[i] = true;
        start = idx + term.length;
      }
      if (matchedToken) break;
    }
    if (!matchedToken && token.length >= 2) {
      for (const ch of token) {
        if (!/[\u4e00-\u9fff]/.test(ch)) continue;
        for (let i = 0; i < lower.length; i++) {
          if (lower[i] === ch) mask[i] = true;
        }
      }
    }
  }

  const parts: Array<{ text: string; match: boolean }> = [];
  let i = 0;
  while (i < text.length) {
    const m = mask[i];
    let j = i + 1;
    while (j < text.length && mask[j] === m) j++;
    parts.push({ text: text.slice(i, j), match: m });
    i = j;
  }
  return parts;
}
