import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { UiIcon } from './UiIcon';
import {
  clampSheetProgress,
  easeOutCubic,
  easeOutDecelerate,
  mobileSidebarOffset,
  mobileSidebarPeekProgress,
  settleSidebarProgress,
  sheetRelease,
  type DragSample,
} from '../lib/sheet-motion';
import './mobile-sheet-guide.css';

const collapsedHeight = 28;
const defaultPeekHeight = 118;
const expandedHeight = 'min(54dvh, 430px, calc(100dvh - 100px))';
const TAP_DURATION_MS = 260;
const PULL_GUIDE_EXIT_MS = 260;

const mobileHeight = (progress: number) =>
  `calc(${collapsedHeight}px + (${expandedHeight} - ${collapsedHeight}px) * ${1 - progress})`;

function settledMobileStyle(progress: number) {
  const settled = settleSidebarProgress(progress);
  if (settled === 0) {
    return {
      height: expandedHeight,
      transform: 'translate3d(0, 0, 0)',
    };
  }
  if (settled === 1) {
    return {
      height: expandedHeight,
      transform: `translate3d(0, calc(100% - ${collapsedHeight}px), 0)`,
    };
  }
  return {
    height: mobileHeight(settled),
    transform: 'translate3d(0, 0, 0)',
  };
}

type GestureState = {
  id: number;
  origin: number;
  start: number;
  expandedPx: number;
  travel: number;
  mobile: boolean;
  startedOnHandle: boolean;
  moved: boolean;
  tapTarget: number;
  samples: DragSample[];
};

/** Desktop side drawer; mobile bottom sheet. Both are controlled manually. */
export function FloatingSidebar({
  children,
  campus = false,
}: {
  children: ReactNode;
  campus?: boolean;
}) {
  const [mobile, setMobile] = useState(() => window.matchMedia('(max-width: 700px)').matches);
  const [progress, setProgress] = useState(() => {
    if (!window.matchMedia('(max-width: 700px)').matches) return 0;
    return campus ? 0.72 : 1;
  });
  const [dragging, setDragging] = useState(false);
  const [searchRequest, setSearchRequest] = useState(0);
  const [peekPx, setPeekPx] = useState(defaultPeekHeight);
  const [pullGuidePhase, setPullGuidePhase] = useState<'shown' | 'closing' | 'hidden'>(() =>
    window.matchMedia('(max-width: 700px)').matches && campus ? 'shown' : 'hidden',
  );
  const [sheetBelowPeek, setSheetBelowPeek] = useState(false);
  const pullGuideDismissed = useRef(false);
  const pullGuideTimer = useRef<number | null>(null);
  const peekProgressRef = useRef(0.72);
  const initializedCampusPeek = useRef(false);
  const previousCampus = useRef(campus);
  const pendingSearchFocus = useRef(false);
  const dock = useRef<HTMLDivElement>(null);
  const heightGuide = useRef<HTMLDivElement>(null);
  const liveProgress = useRef(progress);
  const motionFrame = useRef<number | null>(null);
  const motionMode = useRef<'settled' | 'dragging' | 'gliding'>('settled');
  const motionMetrics = useRef<{ expandedPx: number; travel: number } | null>(null);
  const gesture = useRef<GestureState | null>(null);
  const collapsed = progress === 1;

  const dismissPullGuide = useCallback(() => {
    if (pullGuideDismissed.current) return;
    pullGuideDismissed.current = true;
    if (pullGuideTimer.current !== null) {
      window.clearTimeout(pullGuideTimer.current);
      pullGuideTimer.current = null;
    }
    setPullGuidePhase((current) => {
      if (current === 'hidden') return current;
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return 'hidden';
      }
      pullGuideTimer.current = window.setTimeout(() => {
        pullGuideTimer.current = null;
        setPullGuidePhase('hidden');
      }, PULL_GUIDE_EXIT_MS);
      return 'closing';
    });
  }, []);

  useEffect(() => {
    return () => {
      if (pullGuideTimer.current !== null) window.clearTimeout(pullGuideTimer.current);
    };
  }, []);

  const cancelMotionFrame = useCallback(() => {
    if (motionFrame.current !== null) cancelAnimationFrame(motionFrame.current);
    motionFrame.current = null;
  }, []);

  const notifyOverlays = useCallback(() => {
    window.dispatchEvent(new Event('foodmap:overlays'));
  }, []);

  const measureMobileMetrics = useCallback(() => {
    const measured = Math.round(heightGuide.current?.getBoundingClientRect().height || 0);
    const expandedPx = Math.max(collapsedHeight + 1, measured || 320);
    const travel = Math.max(1, expandedPx - collapsedHeight);
    return { expandedPx, travel };
  }, []);

  const measureCampusPeek = useCallback(() => {
    const { expandedPx } = measureMobileMetrics();
    const element = dock.current;
    const sidebar = element?.querySelector<HTMLElement>('.sidebar');
    const searchBox = element?.querySelector<HTMLElement>('.search');
    let nextPeekPx = defaultPeekHeight;
    if (sidebar && searchBox) {
      const top = sidebar.getBoundingClientRect().top;
      const bottom = searchBox.getBoundingClientRect().bottom;
      if (bottom > top) {
        nextPeekPx = Math.round(bottom - top + 14);
      }
    }
    nextPeekPx = Math.max(104, Math.min(Math.min(168, expandedPx - 36), nextPeekPx));
    const peekProgress = mobileSidebarPeekProgress(expandedPx, nextPeekPx, collapsedHeight);
    return { peekPx: nextPeekPx, peekProgress };
  }, [measureMobileMetrics]);

  const applyMobileGpuOffset = useCallback((value: number, travel: number) => {
    const element = dock.current;
    if (!element) return;
    element.style.transform = `translate3d(0, ${mobileSidebarOffset(value, travel)}px, 0)`;
  }, []);

  const enterMobileGpuMotion = useCallback(
    (progressValue: number, metrics?: { expandedPx: number; travel: number }) => {
      const element = dock.current;
      if (!element) return { expandedPx: collapsedHeight + 1, travel: 1 };
      if (motionMode.current !== 'settled' && motionMetrics.current) {
        return motionMetrics.current;
      }
      const nextMetrics = metrics ?? measureMobileMetrics();
      motionMetrics.current = nextMetrics;
      element.classList.add('is-sheet-moving');
      element.style.transition = 'none';
      element.style.height = `${nextMetrics.expandedPx}px`;
      applyMobileGpuOffset(progressValue, nextMetrics.travel);
      return nextMetrics;
    },
    [applyMobileGpuOffset, measureMobileMetrics],
  );

  const commitMobileSettled = useCallback(
    (rawValue: number) => {
      cancelMotionFrame();
      const value = settleSidebarProgress(rawValue);
      motionMode.current = 'settled';
      motionMetrics.current = null;
      gesture.current = null;
      liveProgress.current = value;

      const element = dock.current;
      if (element) {
        element.classList.remove('is-sheet-moving', 'is-dragging');
        element.style.removeProperty('transition');
        const settled = settledMobileStyle(value);
        element.style.height = settled.height;
        element.style.transform = settled.transform;
      }
      setProgress(value);
      setDragging(false);
      setSheetBelowPeek(value > peekProgressRef.current + 0.06);
    },
    [cancelMotionFrame],
  );

  const glideMobileTo = useCallback(
    (
      rawTarget: number,
      durationMs: number,
      curve: 'decelerate' | 'cubic' = 'cubic',
      metrics?: { expandedPx: number; travel: number },
    ) => {
      cancelMotionFrame();
      const startProgress = liveProgress.current;
      const target = settleSidebarProgress(rawTarget);
      if (target < startProgress - 0.02 || target < peekProgressRef.current - 0.02) {
        dismissPullGuide();
      }
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const resolvedMetrics =
        motionMode.current !== 'settled' && motionMetrics.current
          ? motionMetrics.current
          : metrics ?? measureMobileMetrics();

      if (
        reducedMotion ||
        durationMs <= 0 ||
        Math.abs(target - startProgress) * resolvedMetrics.travel < 1.5
      ) {
        commitMobileSettled(target);
        return;
      }

      const active = enterMobileGpuMotion(startProgress, resolvedMetrics);
      motionMode.current = 'gliding';
      const easing = curve === 'decelerate' ? easeOutDecelerate : easeOutCubic;
      const startedAt = performance.now();

      const step = (now: number) => {
        const rawT = Math.min(1, (now - startedAt) / durationMs);
        const next = startProgress + (target - startProgress) * easing(rawT);
        liveProgress.current = next;
        applyMobileGpuOffset(next, active.travel);
        if (rawT < 1) {
          motionFrame.current = requestAnimationFrame(step);
        } else {
          motionFrame.current = null;
          commitMobileSettled(target);
        }
      };

      motionFrame.current = requestAnimationFrame(step);
    },
    [
      applyMobileGpuOffset,
      cancelMotionFrame,
      commitMobileSettled,
      dismissPullGuide,
      enterMobileGpuMotion,
      measureMobileMetrics,
    ],
  );

  const settle = useCallback(
    (value: number, duration = 0, curve: 'decelerate' | 'cubic' = 'cubic') => {
      if (mobile) {
        if (value < liveProgress.current - 0.02 || value < peekProgressRef.current - 0.02) {
          dismissPullGuide();
        }
        if (duration > 0) glideMobileTo(value, duration, curve);
        else commitMobileSettled(value);
        return;
      }
      if (campus) value = value >= 0.5 ? 1 : 0;
      cancelMotionFrame();
      liveProgress.current = value;
      setProgress(value);
      setDragging(false);
      gesture.current = null;
    },
    [campus, cancelMotionFrame, commitMobileSettled, dismissPullGuide, glideMobileTo, mobile],
  );

  // Align the initial mobile campus sheet cleanly to expose the heading + search box.
  useLayoutEffect(() => {
    if (!mobile) return;
    if (campus) {
      const { peekPx: measuredPeek, peekProgress } = measureCampusPeek();
      peekProgressRef.current = peekProgress;
      setPeekPx(measuredPeek);
      if (!initializedCampusPeek.current) {
        initializedCampusPeek.current = true;
        commitMobileSettled(peekProgress);
        if (!pullGuideDismissed.current) setPullGuidePhase('shown');
      } else if (!previousCampus.current && !pullGuideDismissed.current && liveProgress.current === 1) {
        commitMobileSettled(peekProgress);
        setPullGuidePhase('shown');
      }
    } else if (previousCampus.current && liveProgress.current >= peekProgressRef.current - 0.04) {
      // Collapse back to the 28px tab when entering a 3D building/canteen model from the peek state.
      commitMobileSettled(1);
    }
    previousCampus.current = campus;
  }, [campus, commitMobileSettled, measureCampusPeek, mobile]);

  useLayoutEffect(() => {
    const element = dock.current;
    if (!element) return;
    if (!mobile) {
      element.style.removeProperty('height');
      element.style.removeProperty('transition');
      return;
    }
    if (motionMode.current !== 'settled') return;
    const settled = settledMobileStyle(liveProgress.current);
    element.style.height = settled.height;
    element.style.transform = settled.transform;
  }, [mobile, progress]);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 700px)');
    const changed = () => {
      cancelMotionFrame();
      motionMode.current = 'settled';
      motionMetrics.current = null;
      gesture.current = null;
      const element = dock.current;
      if (element) {
        element.classList.remove('is-sheet-moving', 'is-dragging');
        element.style.removeProperty('transition');
        element.style.removeProperty('height');
        element.style.removeProperty('transform');
      }
      initializedCampusPeek.current = false;
      const nextProgress = media.matches ? (campus ? 0.72 : 1) : 0;
      liveProgress.current = nextProgress;
      setMobile(media.matches);
      setProgress(nextProgress);
      setDragging(false);
      if (media.matches && campus && !pullGuideDismissed.current) {
        setPullGuidePhase('shown');
      }
    };
    media.addEventListener('change', changed);
    return () => {
      media.removeEventListener('change', changed);
      cancelMotionFrame();
    };
  }, [campus, cancelMotionFrame]);

  useEffect(() => {
    if (!mobile) notifyOverlays();
  }, [progress, mobile, notifyOverlays]);

  useEffect(() => {
    if (!campus || mobile || dragging || (progress !== 0 && progress !== 1)) return;
    // Measure the settled drawer once, including when transitions are disabled.
    const delay = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 300;
    const timer = window.setTimeout(() => window.dispatchEvent(new Event('foodmap:drawer')), delay);
    return () => window.clearTimeout(timer);
  }, [progress, mobile, campus, dragging]);

  useEffect(() => {
    const expandForSearch = () => {
      if (!dock.current?.querySelector('input')) return;
      pendingSearchFocus.current = true;
      settle(0);
      setSearchRequest((request) => request + 1);
    };
    window.addEventListener('foodmap:search', expandForSearch);
    return () => window.removeEventListener('foodmap:search', expandForSearch);
  }, [settle]);

  useEffect(() => {
    if (!pendingSearchFocus.current) return;
    // Focus after React has removed inert from the expanded content.
    dock.current?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
    pendingSearchFocus.current = false;
  }, [searchRequest, campus]);

  const handleDockPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const target = e.target;
    if (e.button !== 0 || !e.isPrimary || gesture.current || !(target instanceof Element)) return;

    const onHandle = !!target.closest('.sidebar-handle');
    const onMobileTop =
      mobile &&
      !!target.closest('.sidebar-top') &&
      !target.closest('button, a, input, select, textarea');
    const onMobilePeekBody =
      mobile &&
      liveProgress.current > 0.05 &&
      !!target.closest('.sidebar') &&
      !target.closest('.venue-list, button, a, input, select, textarea');

    if (!onHandle && !onMobileTop && !onMobilePeekBody) return;

    e.currentTarget.setPointerCapture(e.pointerId);

    if (mobile) {
      const wasGliding = motionMode.current === 'gliding';
      if (wasGliding) {
        cancelMotionFrame();
        motionMode.current = 'dragging';
      }
      const metrics =
        motionMode.current !== 'settled' && motionMetrics.current
          ? motionMetrics.current
          : measureMobileMetrics();
      const start = liveProgress.current;
      gesture.current = {
        id: e.pointerId,
        origin: e.clientY,
        start,
        expandedPx: metrics.expandedPx,
        travel: metrics.travel,
        mobile: true,
        startedOnHandle: onHandle,
        moved: false,
        tapTarget: start > 0.5 ? 0 : 1,
        samples: [{ position: e.clientY, time: e.timeStamp }],
      };
      return;
    }

    const travel = Math.max(1, (dock.current?.offsetWidth || 328) + 20);
    liveProgress.current = progress;
    gesture.current = {
      id: e.pointerId,
      origin: e.clientX,
      start: progress,
      expandedPx: 0,
      travel,
      mobile: false,
      startedOnHandle: onHandle,
      moved: false,
      tapTarget: progress > 0.5 ? 0 : 1,
      samples: [{ position: e.clientX, time: e.timeStamp }],
    };
    setDragging(true);
  };

  const handleDockPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    const delta = (g.mobile ? e.clientY : e.clientX) - g.origin;

    if (g.mobile) {
      if (!g.moved) {
        if (Math.abs(delta) <= 5) return;
        g.moved = true;
        const active = enterMobileGpuMotion(g.start, {
          expandedPx: g.expandedPx,
          travel: g.travel,
        });
        g.expandedPx = active.expandedPx;
        g.travel = active.travel;
        motionMode.current = 'dragging';
      }
      g.samples.push({ position: e.clientY, time: e.timeStamp });
      while (g.samples.length > 2 && e.timeStamp - g.samples[1].time > 100) g.samples.shift();
      const next = clampSheetProgress(g.start + delta / g.travel);
      liveProgress.current = next;
      // As soon as the user pulls the sheet upward, smoothly fade out the pull-up prompt.
      if (delta < -6 || next < peekProgressRef.current - 0.025) {
        dismissPullGuide();
      } else if (next > peekProgressRef.current + 0.06 && !sheetBelowPeek) {
        setSheetBelowPeek(true);
      }
      if (motionFrame.current === null) {
        motionFrame.current = requestAnimationFrame(() => {
          motionFrame.current = null;
          applyMobileGpuOffset(liveProgress.current, g.travel);
        });
      }
      return;
    }

    if (Math.abs(delta) > 5) g.moved = true;
    setProgress(clampSheetProgress(g.start - delta / g.travel));
  };

  const handleDockPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    gesture.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (g.mobile) {
      if (e.type !== 'pointerup') {
        if (motionMode.current !== 'settled') commitMobileSettled(liveProgress.current);
        return;
      }
      if (!g.moved) {
        if (g.startedOnHandle) {
          glideMobileTo(g.tapTarget, TAP_DURATION_MS, 'cubic', {
            expandedPx: g.expandedPx,
            travel: g.travel,
          });
        } else if (motionMode.current !== 'settled') {
          commitMobileSettled(liveProgress.current);
        }
        return;
      }

      cancelMotionFrame();
      const next = clampSheetProgress(g.start + (e.clientY - g.origin) / g.travel);
      liveProgress.current = next;
      applyMobileGpuOffset(next, g.travel);

      const motion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? { progress: next, duration: 0 }
        : sheetRelease(g.samples, { position: e.clientY, time: e.timeStamp }, next, g.travel);

      if (motion.duration > 0) {
        glideMobileTo(motion.progress, motion.duration, 'decelerate', {
          expandedPx: g.expandedPx,
          travel: g.travel,
        });
      } else {
        commitMobileSettled(motion.progress);
      }
      return;
    }

    if (e.type !== 'pointerup') {
      settle(progress >= 0.5 ? 1 : 0);
      return;
    }
    const delta = -(e.clientX - g.origin);
    const next = clampSheetProgress(g.start + delta / g.travel);
    settle(
      !g.moved
        ? g.tapTarget
        : delta > 40
          ? 1
          : delta < -40
            ? 0
            : next >= 0.5
              ? 1
              : 0,
    );
  };

  const handleContentFocusCapture = (e: FocusEvent<HTMLDivElement>) => {
    if (!mobile || !campus) return;
    if (e.target instanceof HTMLInputElement && liveProgress.current > 0.35) {
      dismissPullGuide();
      glideMobileTo(0, TAP_DURATION_MS, 'cubic');
    }
  };

  const showPullGuide = mobile && campus && !sheetBelowPeek && pullGuidePhase !== 'hidden';

  return (
    <>
      {showPullGuide && (
        <button
          type="button"
          className={`mobile-sheet-guide${pullGuidePhase === 'closing' ? ' is-closing' : ''}`}
          style={{ ['--sheet-guide-bottom' as string]: `${peekPx + 10}px` }}
          aria-label="上拉查看更多内容，轻触也可直接展开"
          onClick={() => {
            dismissPullGuide();
            glideMobileTo(0, TAP_DURATION_MS, 'cubic');
          }}
        >
          <span className="mobile-sheet-guide-chevrons" aria-hidden="true">
            <svg viewBox="0 0 14 14" fill="none">
              <path
                className="mobile-sheet-guide-chevron-top"
                d="M3 7.5 7 3.8l4 3.7"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                className="mobile-sheet-guide-chevron-bot"
                d="M3 11.4 7 7.7l4 3.7"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <span>上拉查看更多内容</span>
        </button>
      )}
      <div
        ref={dock}
        className={`sidebar-dock ${dragging ? 'is-dragging' : ''} ${collapsed ? 'is-collapsed' : ''}`}
        style={
          mobile
            ? undefined
            : { transform: `translateX(calc((-100% - 20px) * ${progress}))` }
        }
        onPointerDown={handleDockPointerDown}
        onPointerMove={handleDockPointerMove}
        onPointerUp={handleDockPointerEnd}
        onPointerCancel={handleDockPointerEnd}
        onLostPointerCapture={handleDockPointerEnd}
        onTransitionEnd={(e) => {
          if (e.target !== e.currentTarget || gesture.current || mobile) return;
          notifyOverlays();
        }}
      >
        {mobile && (
          <div
            ref={heightGuide}
            className="sidebar-height-guide"
            style={{ height: expandedHeight }}
            aria-hidden="true"
          />
        )}
        <div
          id="place-drawer"
          className="sidebar-content"
          inert={collapsed && !dragging}
          onFocusCapture={handleContentFocusCapture}
        >
          {children}
        </div>
        <button
          className={`sidebar-handle${showPullGuide && pullGuidePhase === 'shown' ? ' is-guide-active' : ''}`}
          aria-controls="place-drawer"
          aria-expanded={!collapsed}
          aria-label={collapsed ? '展开地点列表' : '收起地点列表'}
          title={mobile ? '向上拉展开，向下拉收起；也可点击' : '左右拖动或点击，收起／展开地点列表'}
          onClick={(e) => {
            if (e.detail === 0) settle(collapsed ? 0 : 1, mobile ? TAP_DURATION_MS : 0, 'cubic');
          }}
          onKeyDown={(e) => {
            const closeKey = mobile ? 'ArrowDown' : 'ArrowLeft';
            const openKey = mobile ? 'ArrowUp' : 'ArrowRight';
            if (e.key === closeKey || e.key === openKey) {
              e.preventDefault();
              settle(e.key === closeKey ? 1 : 0, mobile ? TAP_DURATION_MS : 0, 'cubic');
            }
          }}
        >
          <UiIcon name="chevron-right" size={14} className={collapsed ? '' : 'points-left'} />
        </button>
      </div>
    </>
  );
}
