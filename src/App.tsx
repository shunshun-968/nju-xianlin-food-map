import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SceneHandle } from './components/MapScene';
// 导航样式也作用于校园页，保持首屏样式不随三维代码的懒加载改变。
import './components/fourth-canteen.css';
import { CampusMap } from './components/CampusMap';
import { UiIcon } from './components/UiIcon';
import { CompassRose } from './components/CompassRose';
import { FloatingSidebar } from './components/FloatingSidebar';
import { DraggableDetailPanel, type DetailSheetPosition } from './components/DraggableDetailPanel';
import { LoginGuide } from './components/LoginGuide';
import { LoadingProgress } from './components/LoadingProgress';
import { southGateCartStall } from './data/south-gate-cart';
import { yifuKioskOfferings, yifuKioskServiceNote, yifuKioskStall } from './data/yifu-kiosk';
import { defaultNinanMealMode, ninanHutStall, type NinanMealMode } from './data/ninan-hut';
import { NinanHutDetails } from './components/NinanHutDetails';
import { ThemeToggle } from './components/ThemeToggle';
import { useInterfaceTheme } from './lib/use-interface-theme';
import { useAppNavigation } from './lib/use-app-navigation';
import { useCampusGreeting } from './lib/use-campus-greeting';
import { useRevealActiveItem } from './lib/use-reveal-active-item';
import { useModelOverlayLayout } from './lib/use-model-overlay-layout';
import { preloadSceneRoute } from './lib/scene-loading';
import { catalogRepository } from './services/catalog';
import { getIndoorCanteen, getIndoorWindow } from './data/indoor-canteens';
import type { Catalog, MapTheme, View } from './domain';
import { AccountPanel, useAccount, type AccountView } from './components/community/AccountPanel';
import { DetailSheetHandle } from './components/community/DetailSheetHandle';
import { FeedbackDialog } from './components/community/FeedbackDialog';
import type { FeedbackDraft, FeedbackEntry } from './components/community/feedback';
import {
  clearFeedbackLoginDraft,
  hasFeedbackLoginDraft,
  readFeedbackLoginDraft,
  saveFeedbackLoginDraft,
} from './components/community/feedback-login-draft';
import { ImageLightboxHost } from './components/community/ImageLightbox';
import { prepareCommentDraft } from './components/community/photo-draft';
import { WindowProfile } from './components/community/WindowProfile';
import { SearchResultCard } from './components/SearchResultCard';
import { searchFoodCatalog } from './lib/food-search';
import type { AdminTab } from './components/community/AdminPanel';
import { communityAvailable, sendPresence, startLogin } from './services/community';
import './community.css';

function readVisitorId(): string {
  const key = 'foodmap:visitor-id';
  try {
    const existing = localStorage.getItem(key);
    if (existing && /^[\w-]{8,64}$/.test(existing)) return existing;
    const created =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    localStorage.setItem(key, created);
    return created;
  } catch {
    return `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

// 校园地图是二维页面；进入建筑时才下载 Three.js 和三维场景。
const MapScene = lazy(() => import('./components/MapScene').then((module) => ({ default: module.MapScene })));
const AdminPanel = lazy(() => import('./components/community/AdminPanel').then((module) => ({ default: module.AdminPanel })));
const AboutLetter = lazy(() => import('./components/AboutLetter').then((module) => ({ default: module.AboutLetter })));

function feedbackDraftKey(entry: FeedbackEntry) {
  return `${entry.source}:${entry.venueId ?? ''}:${entry.stallId ?? ''}`;
}
const StallCommunity = lazy(() => import('./components/community/StallCommunity').then((module) => ({ default: module.StallCommunity })));

export default function App({ initialLoginError = '' }: { initialLoginError?: string }) {
  const [interfaceTheme, setInterfaceTheme] = useInterfaceTheme();
  const [data, setData] = useState<Catalog | null>(null),
    [error, setError] = useState('');
  const { account, error: sessionError, loading: sessionLoading, reload: reloadAccount, logout,
    notice: sessionNotice, dismissNotice } = useAccount();
  const [restoringFeedback, setRestoringFeedback] = useState(() => communityAvailable() && hasFeedbackLoginDraft());
  const [accountView, setAccountView] = useState<AccountView | null>(() =>
    initialLoginError && !restoringFeedback ? (window.location.hash === '#community' ? 'login' : 'account') : null,
  );
  const [loginError, setLoginError] = useState(initialLoginError);
  const [feedbackEntry, setFeedbackEntry] = useState<FeedbackEntry | null>(() =>
    restoringFeedback ? { source: 'home' } : null,
  );
  const [feedbackDraft, setFeedbackDraft] = useState<FeedbackDraft | null>(null);
  const [feedbackDraftError, setFeedbackDraftError] = useState('');
  const feedbackDrafts = useRef(new Map<string, FeedbackDraft>());
  useEffect(() => {
    if (!restoringFeedback) return;
    let active = true;
    void readFeedbackLoginDraft().then(({ draft, error }) => {
      if (!active) return;
      setFeedbackDraft(draft);
      setFeedbackDraftError(error);
      if (draft) setFeedbackEntry((entry) => entry && draft.entry);
      setRestoringFeedback(false);
    });
    return () => { active = false; };
  }, [restoringFeedback]);

  function openFeedback(entry: FeedbackEntry) {
    const draft = entry.source === 'home'
      ? [...feedbackDrafts.current.values()].at(-1) ?? null
      : feedbackDrafts.current.get(feedbackDraftKey(entry)) ?? null;
    setFeedbackDraft(draft);
    setFeedbackDraftError('');
    setFeedbackEntry(draft?.entry ?? entry);
  }

  function closeFeedback(draft: FeedbackDraft | null) {
    if (feedbackEntry) feedbackDrafts.current.delete(feedbackDraftKey(feedbackEntry));
    if (draft) feedbackDrafts.current.set(feedbackDraftKey(draft.entry), draft);
    clearFeedbackLoginDraft();
    setRestoringFeedback(false);
    setFeedbackEntry(null);
    setLoginError('');
  }
  const [favoriteEpoch, setFavoriteEpoch] = useState(0);
  const refreshFavorites = () => setFavoriteEpoch((n) => n + 1);
  const [contentEpoch, setContentEpoch] = useState(0);
  const [catalogEpoch, setCatalogEpoch] = useState(0);
  const [adminView, setAdminView] = useState<{
    tab?: AdminTab;
    stallId: string | null;
    commentId?: string | null;
    nonce?: number;
  } | null>(null);
  const [focusComment, setFocusComment] = useState<{ id: string; nonce: number; single?: boolean } | null>(null);
  const [activeDetailTab, setActiveDetailTab] = useState<'profile' | 'community'>('profile');
  useEffect(() => {
    if (account.user?.role !== 'admin') setAdminView(null);
  }, [account.user?.role]);
  const visitorId = useRef<string | null>(null);
  useEffect(() => {
    if (!communityAvailable()) return;
    const id = visitorId.current ?? (visitorId.current = readVisitorId());
    const beat = () => {
      if (document.visibilityState !== 'hidden') sendPresence(id);
    };
    beat();
    const timer = window.setInterval(beat, 25_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') beat();
    };
    const onLeave = () => sendPresence(id, true);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onLeave);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onLeave);
    };
  }, [account.user?.draftScope]);
  const detailScroll = useRef<HTMLDivElement>(null);
  const communitySection = useRef<HTMLDivElement>(null);
  const refreshCatalog = () => setCatalogEpoch((n) => n + 1);
  const {
    view,
    stallId,
    showInfo,
    showCommunity,
    setStallId,
    setShowInfo,
    setShowCommunity,
    openStall,
    navigate: changeView,
  } = useAppNavigation();
  const modelVenueId = view.level === 'campus' ? undefined : view.venueId;
  const modelFloorId = view.level === 'floor' ? view.floorId : undefined;
  useEffect(() => {
    // 全部场所共用按需准备入口；展示层负责报错，预加载失败不产生未处理拒绝。
    void preloadSceneRoute(view).catch(() => {});
  }, [view.level, modelVenueId, modelFloorId]);
  const alternateCampusGreeting = useCampusGreeting(view.level);
  const [theme] = useState<MapTheme>('garden');
  const [ninanMeal, setNinanMeal] = useState<NinanMealMode>(() => defaultNinanMealMode(interfaceTheme === 'night'));
  const visitingNinan = view.level !== 'campus' && view.venueId === 'v-hut';
  const requestedNinanMeal = useRef<NinanMealMode | null>(null);
  useEffect(() => {
    if (visitingNinan) {
      setNinanMeal(requestedNinanMeal.current ?? defaultNinanMealMode(interfaceTheme === 'night'));
    }
    requestedNinanMeal.current = null;
  }, [visitingNinan, interfaceTheme]);
  const changeNinanMeal = (meal: NinanMealMode) => {
    const nextTheme = meal === 'dinner' ? 'night' : 'day';
    // 餐段与全站昼夜同步；保留用户主动选择的午餐，避免主题变化将其重置为早餐。
    requestedNinanMeal.current = nextTheme !== interfaceTheme ? meal : null;
    setNinanMeal(meal);
    setInterfaceTheme(nextTheme);
  };
  const [query, setQuery] = useState(''),
    [filter, setFilter] = useState('all');
  const [showMapLabels, setShowMapLabels] = useState(true);
  const scene = useRef<SceneHandle>(null);
  const search = useRef<HTMLInputElement>(null);
  const [aboutDialog, setAboutDialog] = useState<HTMLElement | null>(null);
  const header = useRef<HTMLElement>(null);
  const mapArea = useRef<HTMLElement>(null);
  useModelOverlayLayout(mapArea);
  const [headerOpen, setHeaderOpen] = useState(true);
  const initialHeader = useRef(true);
  const exploreMap = useCallback(() => {
    initialHeader.current = false;
    setHeaderOpen(false);
  }, []);
  const [mobile, setMobile] = useState(() => window.matchMedia('(max-width: 700px)').matches);
  const [detailPosition, setDetailPosition] = useState<DetailSheetPosition>('default');
  const [composerHost, setComposerHost] = useState<HTMLDivElement | null>(null);
  const mapPickedAt = useRef(-Infinity);
  const detailExpanded = detailPosition === 'expanded';
  const detailCollapsed = detailPosition === 'collapsed';
  const [detailCoversHeader, setDetailCoversHeader] = useState(false);
  const [detailSheetAnimating, setDetailSheetAnimating] = useState(false);
  const [detailBodyScrolling, setDetailBodyScrolling] = useState(false);
  const detailBodyScrollingRef = useRef(false);
  const detailScrollRaf = useRef<number | null>(null);
  const detailScrollIdleTimer = useRef<number | null>(null);
  const [writingComment, setWritingComment] = useState(false);
  const communityEnabled = communityAvailable();
  const detailDocked = mobile && communityEnabled;
  const clearDetailScrollMotion = useCallback(() => {
    if (detailScrollRaf.current !== null) {
      cancelAnimationFrame(detailScrollRaf.current);
      detailScrollRaf.current = null;
    }
    if (detailScrollIdleTimer.current !== null) {
      window.clearTimeout(detailScrollIdleTimer.current);
      detailScrollIdleTimer.current = null;
    }
    if (detailBodyScrollingRef.current) {
      detailBodyScrollingRef.current = false;
      setDetailBodyScrolling(false);
    }
  }, []);
  useEffect(() => clearDetailScrollMotion, [clearDetailScrollMotion]);
  useEffect(() => {
    setDetailPosition('default');
    setDetailCoversHeader(false);
    setDetailSheetAnimating(false);
    setWritingComment(false);
    clearDetailScrollMotion();
    if (!stallId) {
      setFocusComment(null);
      setActiveDetailTab('profile');
    }
  }, [stallId, detailDocked, clearDetailScrollMotion]);
  const handleDetailBodyScroll = useCallback(() => {
    if (detailDocked) {
      if (!detailBodyScrollingRef.current) {
        detailBodyScrollingRef.current = true;
        setDetailBodyScrolling(true);
      }
      if (detailScrollIdleTimer.current !== null) {
        window.clearTimeout(detailScrollIdleTimer.current);
      }
      detailScrollIdleTimer.current = window.setTimeout(() => {
        detailScrollIdleTimer.current = null;
        detailBodyScrollingRef.current = false;
        setDetailBodyScrolling(false);
      }, 160);
    }
    if (!communityEnabled || detailScrollRaf.current !== null) return;
    detailScrollRaf.current = requestAnimationFrame(() => {
      detailScrollRaf.current = null;
      const container = detailScroll.current;
      const comm = communitySection.current;
      if (!container || !comm) return;
      const remaining = container.scrollHeight - container.clientHeight - container.scrollTop;
      const commTop = comm.getBoundingClientRect().top - container.getBoundingClientRect().top;
      const next =
        commTop <= 40 || (remaining < 1 && container.scrollTop > 0) ? 'community' : 'profile';
      setActiveDetailTab((prev) => (prev === next ? prev : next));
    });
  }, [communityEnabled, detailDocked]);
  useEffect(() => {
    const container = detailScroll.current;
    const section = communitySection.current;
    if (showCommunity && section && container) {
      const top = container.scrollTop + section.getBoundingClientRect().top - container.getBoundingClientRect().top;
      container.scrollTo({ top, behavior: 'instant' });
      setActiveDetailTab('community');
    }
  }, [showCommunity, detailDocked, data, stallId]);
  useEffect(() => {
    if (!showCommunity) setWritingComment(false);
  }, [showCommunity]);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 700px)');
    const changed = () => {
      setMobile(media.matches);
      initialHeader.current = true;
      setHeaderOpen(true);
    };
    media.addEventListener('change', changed);
    return () => media.removeEventListener('change', changed);
  }, []);
  const [highlightedVenueId, setHighlightedVenueId] = useState<string | null>(null);
  const [hoveredFloorId, setHoveredFloorId] = useState<string | null>(null);
  const activeListRef = useRevealActiveItem(view.level === 'campus' ? highlightedVenueId : stallId);
  const highlightVenue = useCallback((id: string | null) => {
    const focused = document.activeElement?.closest('[data-place-id], [data-venue]');
    setHighlightedVenueId(
      id || focused?.getAttribute('data-place-id') || focused?.getAttribute('data-venue') || null,
    );
  }, []);
  useEffect(() => {
    window.dispatchEvent(new Event('foodmap:overlays'));
  }, [headerOpen, interfaceTheme]);
  const hideHeader = () => {
    if (showInfo || accountView) return;
    if (
      document.activeElement instanceof HTMLElement &&
      header.current?.contains(document.activeElement)
    )
      document.activeElement.blur();
    setHeaderOpen(false);
  };
  const leaveDesktopHeader = (event: React.PointerEvent) => {
    if (mobile || initialHeader.current) return;
    const next = event.relatedTarget;
    // The thin top-edge zone bridges the gap to the sliding header.
    if (
      next instanceof Element &&
      next.closest('.header, .header-reveal, .desktop-header-hoverzone')
    )
      return;
    hideHeader();
  };
  const navigate = useCallback(
    (next: View) => {
      changeView(next);
      setHighlightedVenueId(null);
    },
    [changeView],
  );
  useEffect(() => {
    setHighlightedVenueId(null);
    setHoveredFloorId(null);
  }, [view]);
  useEffect(() => {
    setHoveredFloorId(null);
  }, [query]);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // One press dismisses only the topmost surface; held keys must not skip levels.
        if (event.repeat || event.isComposing || event.defaultPrevented) return;
        if (event.target instanceof HTMLElement && event.target.closest('dialog[open]')) return;
        event.preventDefault();
        if (showInfo) setShowInfo(false);
        else if (detailDocked && writingComment) setWritingComment(false);
        else if (detailDocked && detailExpanded) setDetailPosition('default');
        else if (stallId) setStallId(null);
        else if (view.level === 'floor') navigate({ level: 'building', venueId: view.venueId });
        else if (view.level === 'building') navigate({ level: 'campus' });
        return;
      }
      if (
        !showInfo &&
        event.key === '/' &&
        !(event.target instanceof HTMLElement &&
          event.target.closest('input, textarea, select, [contenteditable], dialog')) &&
        search.current
      ) {
        event.preventDefault();
        window.dispatchEvent(new Event('foodmap:search'));
      }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [showInfo, stallId, view, navigate, detailDocked, detailExpanded, writingComment]);
  useEffect(() => {
    if (!aboutDialog) return;
    const previous = document.activeElement;
    const dialog = aboutDialog;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.tabIndex = -1;
    // 先把焦点放在信件容器，打开时不让关闭键出现悬停或键盘焦点装饰。
    dialog.focus({ preventScroll: true });
    const trapFocus = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const buttons = [...dialog.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], [tabindex="0"]')]
        .filter((element) => element.getClientRects().length > 0);
      const first = buttons[0],
        last = buttons[buttons.length - 1];
      if (!first || document.activeElement === dialog) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    dialog.addEventListener('keydown', trapFocus);
    return () => {
      dialog.removeEventListener('keydown', trapFocus);
      document.body.style.overflow = previousOverflow;
      const returnTarget = previous instanceof HTMLElement && previous !== document.body && previous.isConnected
        ? previous
        : document.querySelector<HTMLElement>('.header-nav .about');
      returnTarget?.focus({ preventScroll: true });
    };
  }, [aboutDialog]);
  useEffect(() => {
    const controller = new AbortController();
    catalogRepository
      .load(controller.signal)
      .then((result) => { setData(result); setError(''); })
      .catch((e) => {
        if (e.name !== 'AbortError') setError(e.message);
      });
    return () => controller.abort();
  }, [catalogEpoch]);
  useEffect(() => {
    if (!communityAvailable()) return;
    const reload = () => { if (document.visibilityState === 'visible') setCatalogEpoch((n) => n + 1); };
    const interval = window.setInterval(reload, 30_000);
    document.addEventListener('visibilitychange', reload);
    return () => { window.clearInterval(interval); document.removeEventListener('visibilitychange', reload); };
  }, []);
  const pick = useCallback(
    (kind: string, id: string) => {
      if (kind === 'venue') navigate({ level: 'building', venueId: id });
      if (kind === 'floor' && data) {
        const floor = data.floors.find((f) => f.id === id);
        if (floor) navigate({ level: 'floor', venueId: floor.venueId, floorId: id });
      }
      if (kind === 'stall') {
        // Keep the follow-up tap on a newly covered map position from opening a photo.
        mapPickedAt.current = performance.now();
        setStallId(id);
      }
    },
    [data, navigate],
  );
  const venue = data?.venues.find((v) => view.level !== 'campus' && v.id === view.venueId);
  const floor = data?.floors.find((f) => view.level === 'floor' && f.id === view.floorId);
  const floorStalls = data?.stalls.filter((s) => s.floorId === floor?.id);
  const stall = data?.stalls.find((s) => s.id === stallId);
  const feedbackStallVenue = stall && data?.floors.find((row) => row.id === stall.floorId)?.venueId;
  const indoorCanteen = getIndoorCanteen(floor?.id);
  const isModeledFloor = !!indoorCanteen;
  const isEighthFloor = indoorCanteen?.style === 'eighth';
  const hasOfferings =
    isEighthFloor ||
    indoorCanteen?.style === 'minzu' ||
    indoorCanteen?.style === 'twelfth' ||
    indoorCanteen?.style === 'faculty' ||
    indoorCanteen?.style === 'eleventh' || indoorCanteen?.style === 'tenth';
  const isSouthCart = venue?.id === 'v-south';
  const isYifuKiosk = venue?.id === 'v-yifu';
  const isNinanHut = venue?.id === 'v-hut';
  const isSingleWindowVenue = isSouthCart || isYifuKiosk || isNinanHut;
  const modelWindowCount = indoorCanteen?.faces.reduce(
    (total, face) => total + face.windowCount,
    0,
  );
  const modelWindowNumber = (id: string) => {
    if (indoorCanteen?.showWindowNumbers === false) return undefined;
    const localNumber = Number(id.match(/-w(\d+)$/)?.[1]);
    const face = indoorCanteen?.faces.find((row) => row.faceId === id.replace(/-w\d+$/, ''));
    if (!face || !localNumber) return undefined;
    return face.windowNumbers?.[localNumber - 1] ?? localNumber;
  };
  const stallFace =
    indoorCanteen && stall
      ? indoorCanteen.faces.find((face) => face.faceId === stall.id.replace(/-w\d+$/, ''))
      : undefined;
  const detailTitle = stall && (stall.profile || hasOfferings ? stall.name : stallFace?.name || stall.name);
  const offeringWindow =
    hasOfferings && stall ? getIndoorWindow(indoorCanteen, stall.id) : undefined;
  const sharedNumbers = offeringWindow
    ? [
        ...new Set(
          (data?.stalls ?? [])
            .map((row) => getIndoorWindow(indoorCanteen, row.id))
            .filter((row) => row?.shopId === offeringWindow.shopId)
            .flatMap((row) => row!.windowNumbers),
        ),
      ].sort((a, b) => a - b)
    : [];
  const trimmedQuery = query.trim();
  const hasQuery = trimmedQuery.length > 0;
  const campusSearch = useMemo(
    () => (data && hasQuery ? searchFoodCatalog(data, trimmedQuery, { filter }) : null),
    [data, hasQuery, trimmedQuery, filter],
  );
  const stableCampusMatchedIdsRef = useRef<ReadonlySet<string> | undefined>(undefined);
  const campusMatchedVenueIds = useMemo(() => {
    const next = campusSearch?.matchedVenueIds;
    const prev = stableCampusMatchedIdsRef.current;
    if (
      next === prev ||
      (next && prev && next.size === prev.size && [...next].every((id) => prev.has(id)))
    ) {
      return prev;
    }
    stableCampusMatchedIdsRef.current = next;
    return next;
  }, [campusSearch]);
  const buildingSearch = useMemo(
    () =>
      data && hasQuery && view.level === 'building' && !isSingleWindowVenue
        ? searchFoodCatalog(data, trimmedQuery, { venueId: view.venueId })
        : null,
    [data, hasQuery, view.level, modelVenueId, isSingleWindowVenue],
  );
  const buildingFallbackSearch = useMemo(
    () =>
      data &&
      hasQuery &&
      view.level === 'building' &&
      !isSingleWindowVenue &&
      buildingSearch?.results.length === 0
        ? searchFoodCatalog(data, trimmedQuery)
        : null,
    [data, hasQuery, view.level, isSingleWindowVenue, buildingSearch, trimmedQuery],
  );
  const visible = data?.venues.filter((v) => filter === 'all' || v.kind === filter);
  return (
    <div
      className={`app floating-shell theme-${theme} view-${view.level} ${headerOpen ? 'header-open' : 'header-hidden'}${isModeledFloor || isSingleWindowVenue ? ' fourth-model-active' : ''}`}
      data-interface-theme={interfaceTheme}
    >
      {!mobile && (
        <div
          className="desktop-header-hoverzone"
          aria-hidden="true"
          onPointerEnter={() => setHeaderOpen(true)}
          onPointerLeave={leaveDesktopHeader}
        />
      )}
      <button
        className="header-reveal"
        aria-label="展开顶部导航"
        aria-controls="floating-header"
        aria-expanded={headerOpen}
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse') setHeaderOpen(true);
        }}
        onPointerLeave={leaveDesktopHeader}
        onFocus={() => setHeaderOpen(true)}
        onClick={() => setHeaderOpen(true)}
      >
        <span aria-hidden="true" />
      </button>
      <header
        ref={header}
        id="floating-header"
        className="header"
        inert={!headerOpen && !accountView}
        onPointerEnter={() => setHeaderOpen(true)}
        onPointerLeave={leaveDesktopHeader}
        onFocusCapture={() => setHeaderOpen(true)}
        onBlurCapture={(event) => {
          if (
            !mobile &&
            !accountView &&
            !stallId &&
            !initialHeader.current &&
            !event.currentTarget.contains(event.relatedTarget) &&
            !event.currentTarget.matches(':hover')
          )
            setHeaderOpen(false);
        }}
        onTransitionEnd={() => window.dispatchEvent(new Event('foodmap:overlays'))}
      >
        <a
          className="brand"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            navigate({ level: 'campus' });
          }}
        >
          <span className="brand-mark" aria-hidden="true">
            食<span>✦</span>
          </span>
          <span>
            <strong>仙林食光</strong>
            <small>A TASTE OF XIANLIN</small>
          </span>
        </a>
        <nav className="header-nav" aria-label="主导航">
          <button
            className="nav-active"
            aria-current="page"
            onClick={() => navigate({ level: 'campus' })}
          >
            <UiIcon name="map" size={18} /> 校园探索
          </button>
          <button
            className="about"
            aria-label="关于食光"
            title="关于食光"
            onClick={() => setShowInfo(true)}
          >
            关于食光 <UiIcon name="arrow-up-right" size={15} />
          </button>
          {communityEnabled && (
            <button
              type="button"
              className="nav-feedback"
              aria-label="意见反馈"
              aria-haspopup="dialog"
              title="意见反馈"
              onClick={() => openFeedback({ source: 'home' })}
            >
              <UiIcon name="message" size={16} /> 意见反馈
            </button>
          )}
        </nav>
        <ThemeToggle theme={interfaceTheme} onChange={setInterfaceTheme} />
        <div className="header-location">
          <UiIcon name="pin" size={17} />
          <span>南大仙林校区</span>
        </div>
        <AccountPanel
          account={account}
          view={accountView}
          onOpen={() => setAccountView('account')}
          onClose={() => {
            setAccountView(null);
            setLoginError('');
          }}
          sessionLoading={sessionLoading}
          sessionError={sessionError}
          sessionNotice={sessionNotice}
          loginError={loginError}
          prepareLogin={async () => {
            await prepareCommentDraft(stallId);
            if (stallId) setShowCommunity(accountView === 'login' || activeDetailTab === 'community');
          }}
          reloadAccount={reloadAccount}
          logoutAccount={async () => {
            await logout();
            feedbackDrafts.current.clear();
            clearFeedbackLoginDraft();
          }}
          favoriteEpoch={favoriteEpoch}
          reloadFavorites={refreshFavorites}
          onOpenAdmin={() => setAdminView({ stallId: null })}
          onFeedback={communityEnabled ? () => openFeedback({ source: 'account' }) : undefined}
          onContentChange={() => setContentEpoch((n) => n + 1)}
          stallName={(id) => data?.stalls.find((row) => row.id === id)?.name}
          openFavorite={(row) => { if (row.venueId && row.floorId) openStall(row.venueId, row.floorId, row.id); }}
          openComment={(targetStallId, targetCommentId, single) => {
            const targetStall = data?.stalls.find((s) => s.id === targetStallId);
            const targetFloor = data?.floors.find((f) => f.id === targetStall?.floorId);
            if (targetStall && targetFloor) {
              openStall(targetFloor.venueId, targetFloor.id, targetStall.id);
              setShowCommunity(true);
              setFocusComment({ id: targetCommentId, nonce: Date.now(), single });
            }
          }}
        />
      </header>
      {feedbackEntry && (
        <FeedbackDialog
          key={restoringFeedback ? 'restoring-feedback' : feedbackDraftKey(feedbackEntry)}
          catalog={data}
          entry={feedbackEntry}
          initialDraft={feedbackDraft}
          draftLoading={restoringFeedback}
          draftError={feedbackDraftError}
          signedIn={!!account.user}
          sessionLoading={sessionLoading}
          writes={account.writes}
          loginAvailable={account.loginAvailable}
          loginError={loginError}
          onClose={closeFeedback}
          onLogin={async (draft) => {
            await saveFeedbackLoginDraft(draft);
            await startLogin();
          }}
          onSubmitted={() => {
            feedbackDrafts.current.delete(feedbackDraftKey(feedbackEntry));
            clearFeedbackLoginDraft();
          }}
        />
      )}
      {adminView && account.user?.role === 'admin' && (
        <Suspense fallback={<aside className="account-session-notice" role="status">加载管理后台…</aside>}>
          <AdminPanel
            key={`${account.user.draftScope}:${adminView.nonce ?? 0}`}
            initialTab={adminView.tab}
            initialStallId={adminView.stallId}
            initialCommentId={adminView.commentId ?? null}
            draftScope={account.user.draftScope}
            writes={account.writes}
            onClose={() => setAdminView(null)}
            onPublished={refreshCatalog}
            onContentChange={() => setContentEpoch((n) => n + 1)}
            onOpenStall={(id, commentId) => {
              const target = data?.stalls.find((row) => row.id === id);
              const floor = data?.floors.find((row) => row.id === target?.floorId);
              if (!floor) return;
              openStall(floor.venueId, floor.id, id);
              setShowCommunity(true);
              setFocusComment(commentId ? { id: commentId, nonce: Date.now(), single: true } : null);
            }}
          />
        </Suspense>
      )}
      {sessionNotice && !accountView && (
        <aside className="account-session-notice">
          <span role="status">{sessionNotice}</span>
          <button type="button" aria-label="关闭登录提示" onClick={dismissNotice}>
            <UiIcon name="close" size={16} />
          </button>
        </aside>
      )}
      <main className="workspace">
        <FloatingSidebar campus={view.level === 'campus'}>
          <aside className="sidebar">
            <div className="sidebar-top">
              {view.level !== 'campus' && (
                <div className="eyebrow">
                  <span className="hero-dot" />{' '}
                  {isSingleWindowVenue
                    ? '校园里的烟火气'
                    : view.level === 'building'
                      ? '走进一栋楼，发现一餐饭'
                      : '慢慢挑，找到想吃的那一口'}
                </div>
              )}
              <h1>
                {view.level === 'campus' ? (
                  <>
                    {alternateCampusGreeting ? '是啊' : '今天'}
                    <br />
                    <span>{alternateCampusGreeting ? '吃什么？' : '去哪里吃？'}</span>
                  </>
                ) : indoorCanteen ? (
                  indoorCanteen.name
                ) : (
                  venue?.name
                )}
              </h1>
              {view.level !== 'campus' && !isNinanHut && (
                <p>
                  {isSouthCart
                    ? '开棚营业的小餐车，早餐与夜宵各有滋味。'
                    : isYifuKiosk
                      ? <span className="yifu-location">地点：逸B102</span>
                    : view.level === 'building'
                      ? '转一转这栋建筑，选一层开始探索。'
                      : '走近窗口，看看本大王想吃些什么(๑•̀ㅂ•́)و✧'}
                </p>
              )}
              {view.level === 'campus' && (
                <svg className="hero-art" viewBox="0 0 130 140" fill="none" aria-hidden="true">
                  {!mobile && (
                    <>
                      <ellipse cx="66" cy="118" rx="48" ry="7" fill="currentColor" opacity=".08" />
                      <path
                        d="M24 74h84c-3 27-18 41-42 41S27 101 24 74Z"
                        fill="currentColor"
                        opacity=".13"
                      />
                      <path
                        d="m28 24 3 8 8 3-8 3-3 8-3-8-8-3 8-3ZM112 49l2 5 5 2-5 2-2 5-2-5-5-2 5-2Z"
                        fill="currentColor"
                        opacity=".8"
                      />
                    </>
                  )}
                  <path
                    d="M24 74h84c-3 27-18 41-42 41S27 101 24 74ZM31 86h70M55 115h22M49 120h34"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                  <path
                    d="m79 74 20-53m-10 53 22-49M47 58c-12-13 10-14 0-27M63 57c-10-11 9-14 1-24"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </svg>
              )}
            </div>
            {view.level === 'campus' ? (
              <>
                <label className="search">
                  <UiIcon name="search" size={18} />
                  <input
                    aria-label="搜索食堂、窗口或食物"
                    ref={search}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="搜索食堂、窗口、食物…"
                  />
                  {query ? (
                    <button
                      type="button"
                      className="search-clear"
                      aria-label="清空搜索"
                      onClick={() => {
                        setQuery('');
                        search.current?.focus();
                      }}
                    >
                      <UiIcon name="close" size={16} />
                    </button>
                  ) : null}
                </label>
                <div className="filters" aria-label="场所分类">
                  {[
                    ['all', '全部'],
                    ['canteen', '食堂'],
                    ['cart', '小屋与餐车'],
                  ].map(([key, name]) => (
                    <button
                      key={key}
                      aria-pressed={filter === key}
                      className={filter === key ? 'active' : ''}
                      onClick={() => setFilter(key)}
                    >
                      {name}
                    </button>
                  ))}
                </div>
                {hasQuery && campusSearch && (
                  <div className="list-heading search-results-heading">
                    <strong>相关窗口</strong>
                    <span>
                      {campusSearch.results.length > 0
                        ? `共 ${campusSearch.results.length} 个 · 点击直达`
                        : '暂无匹配'}
                    </span>
                  </div>
                )}
                <div className="venue-list" ref={activeListRef}>
                  {hasQuery && campusSearch ? (
                    <>
                      {campusSearch.results.map((item) => (
                        <SearchResultCard
                          key={item.id}
                          item={item}
                          query={trimmedQuery}
                          highlighted={highlightedVenueId === item.venueId}
                          onHighlight={() => highlightVenue(item.venueId)}
                          onClearHighlight={() => highlightVenue(null)}
                          onSelect={() => {
                            highlightVenue(null);
                            openStall(item.venueId, item.floorId, item.stallId);
                          }}
                        />
                      ))}
                      {campusSearch.results.length === 0 && (
                        <p className="empty-state">
                          没有找到与“{trimmedQuery}”相关的食堂或窗口，试试菜品名或食堂名。
                        </p>
                      )}
                    </>
                  ) : (
                    <>
                      {visible?.map((v) => (
                        <button
                          className={`venue-card ${highlightedVenueId === v.id ? 'is-highlighted' : ''}`}
                          key={v.id}
                          data-place-id={v.id}
                          data-list-item-id={v.id}
                          onPointerEnter={(e) => {
                            if (e.pointerType === 'mouse') highlightVenue(v.id);
                          }}
                          onPointerLeave={(e) => {
                            if (e.pointerType === 'mouse') highlightVenue(null);
                          }}
                          onFocus={(e) => {
                            if (e.currentTarget.matches(':focus-visible')) highlightVenue(v.id);
                          }}
                          onBlur={() => requestAnimationFrame(() => highlightVenue(null))}
                          onClick={() => navigate({ level: 'building', venueId: v.id })}
                        >
                          <span className={`venue-icon ${v.kind}`}>
                            <UiIcon name={v.kind === 'cart' ? 'cart' : 'building'} size={23} />
                          </span>
                          <span className="venue-copy">
                            <strong>{v.name}</strong>
                          </span>
                          <span className="venue-arrow">
                            <UiIcon name="chevron-right" size={17} />
                          </span>
                          <span className="venue-number" aria-hidden="true">
                            {String(
                              (data?.venues.findIndex((venue) => venue.id === v.id) ?? -1) + 1,
                            ).padStart(2, '0')}
                          </span>
                        </button>
                      ))}
                      {visible?.length === 0 && (
                        <p className="empty-state">没有找到这个地点，试试“食堂”或“餐车”。</p>
                      )}
                    </>
                  )}
                </div>
              </>
            ) : (
              <>
                <button
                  className="back-button"
                  onClick={() =>
                    navigate(
                      view.level === 'floor'
                        ? { level: 'building', venueId: view.venueId }
                        : { level: 'campus' },
                    )
                  }
                >
                  <UiIcon name="arrow-left" size={17} />{' '}
                  {view.level === 'floor' ? '返回建筑' : '返回校园地图'}
                </button>
                {communityEnabled && venue && (
                  <button type="button" className="feedback-context-entry" aria-haspopup="dialog"
                    onClick={() => openFeedback({ source: 'venue', venueId: venue.id })}>
                    <UiIcon name="message" size={15} /> 反馈此餐饮地点
                  </button>
                )}
                {isNinanHut ? (
                  <div className="venue-description cart-description">
                    <span className="tiny-tag">呢喃小屋 · 四五六食堂东侧</span>
                    <h3>{ninanMeal === 'breakfast' ? '早餐 · 棚下早茶' : ninanMeal === 'lunch' ? '午餐 · 咖啡饮品' : '晚餐 · 烧烤时间'}</h3>
                    <button
                      className={`stall-card ${stallId === ninanHutStall.id ? 'selected' : ''}`}
                      onClick={() => setStallId(ninanHutStall.id)}
                    >
                      <span className="stall-number"><UiIcon name="cart" size={18} /></span>
                      <span className="stall-copy"><strong>{data?.stalls.find((row) => row.id === ninanHutStall.id && row.profile)?.name ?? '打开小屋详情看板'}</strong></span>
                      <UiIcon name="chevron-right" size={16} />
                    </button>
                  </div>
                ) : isSouthCart ? (
                  <div className="venue-description cart-description">
                    <button
                      className={`stall-card ${stallId === southGateCartStall.id ? 'selected' : ''}`}
                      onClick={() => setStallId(southGateCartStall.id)}
                    >
                      <span className="stall-number"><UiIcon name="cart" size={18} /></span>
                      <span className="stall-copy"><strong>{data?.stalls.find((row) => row.id === southGateCartStall.id && row.profile)?.name ?? '查看餐车窗口'}</strong></span>
                      <UiIcon name="chevron-right" size={16} />
                    </button>
                  </div>
                ) : isYifuKiosk ? (
                  <div className="venue-description cart-description">
                    <button
                      className={`stall-card ${stallId === yifuKioskStall.id ? 'selected' : ''}`}
                      onClick={() => setStallId(yifuKioskStall.id)}
                    >
                      <span className="stall-number"><UiIcon name="cart" size={18} /></span>
                      <span className="stall-copy"><strong>{data?.stalls.find((row) => row.id === yifuKioskStall.id && row.profile)?.name ?? '查看售卖点窗口'}</strong></span>
                      <UiIcon name="chevron-right" size={16} />
                    </button>
                  </div>
                ) : (
                  <>
                    {view.level === 'building' && (
                      <label className="search building-search">
                        <UiIcon name="search" size={18} />
                        <input
                          aria-label="在本建筑内搜索食堂、窗口或食物"
                          ref={search}
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                          placeholder="搜索本建筑窗口、食物…"
                        />
                        {query ? (
                          <button
                            type="button"
                            className="search-clear"
                            aria-label="清空搜索"
                            onClick={() => {
                              setQuery('');
                              search.current?.focus();
                            }}
                          >
                            <UiIcon name="close" size={16} />
                          </button>
                        ) : null}
                      </label>
                    )}
                    <div className="list-heading">
                      <strong>
                        {view.level === 'building'
                          ? hasQuery
                            ? '本建筑相关窗口'
                            : '选择楼层'
                          : '本层窗口'}
                      </strong>
                      <span>
                        {view.level === 'building'
                          ? hasQuery
                            ? buildingSearch && buildingSearch.results.length > 0
                              ? `共 ${buildingSearch.results.length} 个 · 入口已高亮`
                              : '本建筑暂无匹配'
                            : '点击楼层进入'
                          : indoorCanteen?.style === 'ninth'
                            ? '11 家店铺'
                            : indoorCanteen?.style === 'tenth'
                              ? `${floorStalls?.length ?? 0} 个可选窗口`
                              : indoorCanteen
                                ? `${modelWindowCount} 个窗口`
                                : `${floor?.name}`}
                      </span>
                    </div>
                    <div className="venue-list" ref={activeListRef}>
                      {view.level === 'building' ? (
                        hasQuery && buildingSearch ? (
                          <>
                            {buildingSearch.results.map((item) => (
                              <SearchResultCard
                                key={item.id}
                                item={item}
                                query={trimmedQuery}
                                highlighted={hoveredFloorId === item.floorId}
                                onHighlight={() => setHoveredFloorId(item.floorId)}
                                onClearHighlight={() => setHoveredFloorId(null)}
                                onSelect={() => {
                                  setHoveredFloorId(null);
                                  openStall(item.venueId, item.floorId, item.stallId);
                                }}
                              />
                            ))}
                            {buildingSearch.results.length === 0 && (
                              <>
                                <p className="empty-state">
                                  本建筑内未找到与“{trimmedQuery}”相关的窗口。
                                </p>
                                {buildingFallbackSearch && buildingFallbackSearch.results.length > 0 && (
                                  <>
                                    <div className="list-heading search-other-heading">
                                      <strong>其他食堂相关窗口</strong>
                                      <span>共 {buildingFallbackSearch.results.length} 个</span>
                                    </div>
                                    {buildingFallbackSearch.results.map((item) => (
                                      <SearchResultCard
                                        key={item.id}
                                        item={item}
                                        query={trimmedQuery}
                                        onSelect={() => openStall(item.venueId, item.floorId, item.stallId)}
                                      />
                                    ))}
                                  </>
                                )}
                              </>
                            )}
                          </>
                        ) : (
                          data?.floors
                            .filter((f) => f.venueId === venue?.id)
                            .map((f) => {
                              const canteen = getIndoorCanteen(f.id);
                              return (
                                <button
                                  className="floor-card"
                                  key={f.id}
                                  onPointerEnter={(e) => {
                                    if (e.pointerType === 'mouse') setHoveredFloorId(f.id);
                                  }}
                                  onPointerLeave={() => setHoveredFloorId(null)}
                                  onFocus={() => setHoveredFloorId(f.id)}
                                  onBlur={() => setHoveredFloorId(null)}
                                  onClick={() =>
                                    navigate({ level: 'floor', venueId: f.venueId, floorId: f.id })
                                  }
                                >
                                  <b>{canteen ? `${f.level}F` : f.name}</b>
                                  <span>
                                    {canteen?.name || '示例餐饮空间'}
                                  </span>
                                  <UiIcon name="arrow-right" size={19} />
                                </button>
                              );
                            })
                        )
                      ) : floorStalls?.map((s, i) => (
                              <button
                                key={s.id}
                                data-list-item-id={s.id}
                                className={`stall-card ${stallId === s.id ? 'selected' : ''}`}
                                onClick={() => setStallId(s.id)}
                              >
                                <span className="stall-number">
                                  {s.profile ? (s.profile.number ?? '待补充') : indoorCanteen?.style === 'fourth' ? (
                                    <UiIcon name="pin" size={19} />
                                  ) : (
                                    String(modelWindowNumber(s.id) ?? i + 1).padStart(2, '0')
                                  )}
                                </span>
                                <span>
                                  <strong>{s.name}</strong>
                                </span>
                                <UiIcon name="arrow-right" size={19} />
                              </button>
                            ))}
                    </div>
                  </>
                )}
              </>
            )}
          </aside>
        </FloatingSidebar>
        <section
          ref={mapArea}
          className="map-area"
          aria-label="交互地图"
          onPointerEnter={(e) => {
            if (mobile && e.pointerType === 'mouse') hideHeader();
          }}
          onPointerDown={() => {
            if (mobile) hideHeader();
          }}
        >
          {data ? (
            view.level === 'campus' ? (
              <CampusMap
                ref={scene}
                data={data}
                onPick={pick}
                showLabels={showMapLabels}
                nightMode={interfaceTheme === 'night'}
                highlightedVenueId={highlightedVenueId}
                searchHighlightedVenueIds={campusMatchedVenueIds}
                onHighlightVenue={highlightVenue}
                onExplore={mobile ? undefined : exploreMap}
                legacyMobile={mobile}
              />
            ) : (
              <Suspense fallback={<LoadingProgress kind="model" progress={0.06} className="loading model-loading" />}>
              <MapScene
                ref={scene}
                data={data}
                view={view}
                theme={theme}
                interfaceTheme={interfaceTheme}
                paused={
                  showInfo ||
                  (detailDocked &&
                    (detailExpanded ||
                      writingComment ||
                      detailSheetAnimating ||
                      detailBodyScrolling))
                }
                ninanMeal={ninanMeal}
                onNinanMealChange={changeNinanMeal}
                selectedStall={stallId}
                highlightedFloorIds={buildingSearch?.matchedFloorIds}
                focusedFloorId={hoveredFloorId}
                onExplore={mobile ? undefined : exploreMap}
                onPick={pick}
              />
              </Suspense>
            )
          ) : error ? (
            <div className="loading" role="status">
              {error}
            </div>
          ) : (
            <LoadingProgress kind={view.level === 'campus' ? 'campus' : 'model'} progress={0.03} className="loading" />
          )}
          <nav className="breadcrumbs" aria-label="当前层级">
            <button onClick={() => navigate({ level: 'campus' })}>
              <UiIcon name="map" size={16} /> 校园地图
            </button>
            {venue && (
              <>
                <UiIcon name="chevron-right" size={13} />
                <button onClick={() => navigate({ level: 'building', venueId: venue.id })}>
                  {venue.shortName}
                </button>
              </>
            )}
            {floor && (
              <>
                <UiIcon name="chevron-right" size={13} />
                <strong>{floor.name}</strong>
              </>
            )}
          </nav>
          {view.level === 'campus' && <CompassRose />}
          <div className="map-tools">
            <button title="放大" aria-label="放大" onClick={() => scene.current?.zoom(1.25)}>
              <UiIcon name="plus" />
            </button>
            <button title="缩小" aria-label="缩小" onClick={() => scene.current?.zoom(0.8)}>
              <UiIcon name="minus" />
            </button>
            {view.level !== 'campus' && !isModeledFloor && (
              <button
                title="旋转视角"
                aria-label="旋转视角"
                onClick={() => scene.current?.rotate()}
              >
                <UiIcon name="rotate" />
              </button>
            )}
            <button
              title="回到初始视角"
              aria-label="回到初始视角"
              onClick={() => scene.current?.reset()}
            >
              <UiIcon name="reset" />
            </button>
            {view.level === 'campus' && !mobile && (
              <button
                className="name-toggle"
                title={showMapLabels ? '隐藏名称' : '显示名称'}
                aria-label={showMapLabels ? '隐藏名称' : '显示名称'}
                aria-pressed={showMapLabels}
                onClick={() => setShowMapLabels(!showMapLabels)}
              >
                <UiIcon name={showMapLabels ? 'eye' : 'eye-off'} size={20} />
              </button>
            )}
          </div>
          <div className="map-bottom">
            {view.level === 'campus' && mobile && (
              <button
                className="style-toggle"
                aria-pressed={showMapLabels}
                onClick={() => setShowMapLabels(!showMapLabels)}
              >
                <UiIcon name={showMapLabels ? 'eye' : 'eye-off'} size={17} />
                <span>{showMapLabels ? '隐藏名称' : '显示名称'}</span>
              </button>
            )}
          </div>
          {stall && (
            <DraggableDetailPanel
              docked={detailDocked}
              sheetPosition={detailPosition}
              sheetLocked={detailDocked && writingComment}
              sheetResetKey={stall.id}
              onSheetPositionChange={setDetailPosition}
              onSheetClose={() => setStallId(null)}
              onSheetCoversHeaderChange={setDetailCoversHeader}
              onSheetMotionChange={setDetailSheetAnimating}
            >
            <aside key={stall.id} className={`detail-panel${communityEnabled ? ' detail-with-community' : ''}${detailDocked && detailExpanded ? ' is-expanded' : ''}${detailDocked && writingComment ? ' is-writing' : ''}`} aria-label="窗口详情">
              {detailDocked && !writingComment && (
                <DetailSheetHandle
                  expanded={detailExpanded}
                  collapsed={detailCollapsed}
                  onPositionChange={setDetailPosition}
                  onClose={() => setStallId(null)}
                />
              )}
              <div
                className="detail-top"
                tabIndex={detailDocked ? undefined : 0}
                aria-label={detailDocked ? undefined : '窗口详情移动栏，可拖动或使用方向键移动'}
                title={detailDocked ? undefined : '拖动标题栏移动卡片，也可聚焦后用方向键移动'}
              >
                {detailDocked ? (
                  <h2>{writingComment ? '写评论' : detailTitle}</h2>
                ) : (
                  <span className="detail-kicker">{isModeledFloor || isSingleWindowVenue ? '窗口信息' : '示例窗口'}</span>
                )}
                {!detailDocked && <span className="detail-drag-hint" aria-hidden="true">拖动移位</span>}
                <button
                  type="button"
                  aria-label={writingComment ? '返回评论列表' : '关闭窗口详情'}
                  onClick={() => writingComment ? setWritingComment(false) : setStallId(null)}
                >
                  <UiIcon name={writingComment ? 'arrow-left' : 'close'} size={19} />
                </button>
              </div>
              {!detailDocked && <h2>{detailTitle}</h2>}
              {writingComment && <p className="detail-writing-window">{detailTitle}</p>}
              {communityEnabled && (
                <nav className="detail-section-nav" aria-label="窗口详情栏目">
                  <button
                    aria-pressed={activeDetailTab === 'profile'}
                    aria-controls="window-profile-section"
                    onClick={() => {
                      if (detailCollapsed) setDetailPosition('default');
                      setActiveDetailTab('profile');
                      requestAnimationFrame(() => detailScroll.current?.scrollTo({ top: 0, behavior: 'smooth' }));
                    }}
                  >
                    窗口资料
                  </button>
                  <button
                    aria-pressed={activeDetailTab === 'community'}
                    aria-controls="window-community-section"
                    onClick={() => {
                      if (detailCollapsed) setDetailPosition('default');
                      setActiveDetailTab('community');
                      requestAnimationFrame(() => {
                        const body = detailScroll.current;
                        const section = communitySection.current;
                        if (!body || !section) return;
                        body.scrollTo({
                          top: body.scrollTop + section.getBoundingClientRect().top - body.getBoundingClientRect().top,
                          behavior: 'smooth',
                        });
                      });
                    }}
                  >
                    <UiIcon name="message" size={16} /> 评论与图片
                  </button>
                </nav>
              )}
              <div
                className="detail-unified-body"
                ref={detailScroll}
                onScroll={communityEnabled || detailDocked ? handleDetailBodyScroll : undefined}
              >
              <div id="window-profile-section">
                {communityEnabled && feedbackStallVenue && (
                  <div className="feedback-context-actions">
                    <button type="button" className="feedback-context-entry" aria-haspopup="dialog"
                      onClick={() => openFeedback({ source: 'stall', venueId: feedbackStallVenue, stallId: stall.id })}>
                      <UiIcon name="message" size={15} /> 反馈此窗口
                    </button>
                    <button type="button" className="feedback-context-entry" aria-haspopup="dialog"
                      onClick={() => openFeedback({ source: 'menu', venueId: feedbackStallVenue, stallId: stall.id })}>
                      菜单纠错
                    </button>
                  </div>
                )}
                <WindowProfile
                  key={stall.id}
                  stall={stall}
                  allowPointerLightbox={detailDocked ? () => performance.now() - mapPickedAt.current >= 350 : undefined}
                  theme={interfaceTheme}
                  onThemeChange={setInterfaceTheme}
                  ninanMeal={ninanMeal}
                  onNinanMealChange={changeNinanMeal}
                />
                {account.user?.role === 'admin' && account.writes && (
                  <button type="button" className="xhs-window-edit-entry" aria-haspopup="dialog"
                    onClick={() => setAdminView({ stallId: stall.id })}>
                    <UiIcon name="image" size={16} /> 编辑窗口图文
                  </button>
                )}
              </div>
              {communityEnabled && (
                <div
                  id="window-community-section"
                  ref={communitySection}
                >
                  <Suspense fallback={<p className="community-empty" role="status">正在加载评论与图片…</p>}>
                    <StallCommunity
                      stallId={stall.id}
                      account={account}
                      mobile={detailDocked}
                      writing={detailDocked && writingComment}
                      composerHost={detailDocked ? composerHost : null}
                      onWritingChange={setWritingComment}
                      onLogin={() => setAccountView('login')}
                      onFavorite={refreshFavorites}
                      favoriteEpoch={favoriteEpoch}
                      contentEpoch={contentEpoch}
                      focusComment={focusComment}
                      onFocusConsumed={() => setFocusComment(null)}
                      onAdminManageComment={(targetStallId, targetCommentId) =>
                        setAdminView({
                          tab: 'comments',
                          stallId: targetStallId,
                          commentId: targetCommentId,
                          nonce: Date.now(),
                        })
                      }
                    />
                  </Suspense>
                </div>
              )}
              </div>
              {detailDocked && (
                <div ref={setComposerHost} className="stall-community detail-docked-composer" />
              )}
            </aside>
            </DraggableDetailPanel>
          )}
        </section>
      </main>
      {showInfo && (
        <Suspense fallback={null}>
          <AboutLetter
            dialogRef={setAboutDialog}
            onClose={() => setShowInfo(false)}
            onFeedback={communityEnabled ? () => openFeedback({ source: 'about' }) : undefined}
            night={interfaceTheme === 'night'}
          />
        </Suspense>
      )}
      <LoginGuide
        active={
          headerOpen &&
          !sessionLoading &&
          !account.user &&
          !accountView &&
          !feedbackEntry &&
          !showInfo &&
          !adminView &&
          !(detailDocked && (detailExpanded || detailCoversHeader || writingComment))
        }
        night={interfaceTheme === 'night'}
        onOpenLogin={() => setAccountView('login')}
      />
      <ImageLightboxHost />
    </div>
  );
}
