export type ModelGuideKind = 'mouse' | 'touch';
export type GuideKind = ModelGuideKind | 'login' | 'canteen-window';

// localStorage persists per device + browser so each guide only appears on the first visit.
// Memory is a fallback for browsers that disable storage.
const dismissed = new Set<GuideKind>();
const key = (kind: GuideKind) =>
  kind === 'login'
    ? 'foodmap:login-guide:v1'
    : kind === 'canteen-window'
      ? 'foodmap:canteen-window-guide:v1'
      : `foodmap:model-guide:v1:${kind}`;

export function hasSeenGuide(kind: GuideKind) {
  if (dismissed.has(kind)) return true;
  try {
    return localStorage.getItem(key(kind)) === 'seen';
  } catch {
    return false;
  }
}

export function dismissGuide(kind: GuideKind) {
  dismissed.add(kind);
  try {
    localStorage.setItem(key(kind), 'seen');
  } catch {
    // The current page still remembers dismissal when storage is unavailable.
  }
}

export function hasSeenModelGuide(kind: ModelGuideKind) {
  return hasSeenGuide(kind);
}

export function dismissModelGuide(kind: ModelGuideKind) {
  dismissGuide(kind);
}

export function hasSeenLoginGuide() {
  return hasSeenGuide('login');
}

export function dismissLoginGuide() {
  dismissGuide('login');
}

export function hasSeenCanteenWindowGuide() {
  return hasSeenGuide('canteen-window');
}

export function dismissCanteenWindowGuide() {
  dismissGuide('canteen-window');
}
