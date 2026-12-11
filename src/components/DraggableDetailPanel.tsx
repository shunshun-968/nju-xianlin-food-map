import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import {
  clampSheetProgress,
  DETAIL_SHEET_COVERS_HEADER_PROGRESS,
  DETAIL_SHEET_EXPANDED_PROGRESS,
  detailSheetMaxGlide,
  detailSheetMetrics,
  easeOutDecelerate,
  sheetRelease,
  type DragSample,
} from '../lib/sheet-motion';
import './draggable-detail-panel.css';

export type DetailSheetPosition = 'default' | 'expanded' | 'collapsed';

type Position = { x: number; y: number };
type Size = { width: number; height: number };
type Drag = Position & { pointerId: number; clientX: number; clientY: number };
type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'se' | 'sw' | 'ne' | 'nw';
type ResizeState = {
  edge: ResizeEdge;
  pointerId: number;
  clientX: number;
  clientY: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

type SheetGesture = {
  pointerId: number;
  originY: number;
  startProgress: number;
  fullHeight: number;
  travel: number;
  maxComposerLift: number;
  startedOnHandle: boolean;
  moved: boolean;
  samples: DragSample[];
};

const MIN_WIDTH = 340;
const MIN_HEIGHT = 360;

function getSheetMetrics(panel: HTMLElement | null) {
  const viewportHeight = window.visualViewport?.height || window.innerHeight || 740;
  const tabs = panel?.querySelector('.detail-section-nav');
  const collapsedHeight = panel && tabs
    ? Math.ceil(tabs.getBoundingClientRect().bottom - panel.getBoundingClientRect().top
      + (parseFloat(getComputedStyle(panel).paddingBottom) || 0))
    : undefined;
  return detailSheetMetrics(viewportHeight, collapsedHeight);
}

/** Position the outer shell so the card can keep its own entrance animation. */
export function DraggableDetailPanel({
  children,
  docked = false,
  sheetPosition = 'default',
  sheetLocked = false,
  sheetResetKey,
  onSheetPositionChange,
  onSheetClose,
  onSheetCoversHeaderChange,
  onSheetMotionChange,
}: {
  children: ReactNode;
  docked?: boolean;
  sheetPosition?: DetailSheetPosition;
  sheetLocked?: boolean;
  sheetResetKey?: string;
  onSheetPositionChange?: (position: DetailSheetPosition) => void;
  onSheetClose?: () => void;
  onSheetCoversHeaderChange?: (covers: boolean) => void;
  onSheetMotionChange?: (moving: boolean) => void;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const currentPosition = useRef<Position | null>(null);
  const moved = useRef(false);
  const drag = useRef<Drag | null>(null);
  const resize = useRef<ResizeState | null>(null);
  const [position, setPosition] = useState<Position | null>(null);
  const [size, setSize] = useState<Size | null>(null);
  const [dragging, setDragging] = useState(false);
  const [resizing, setResizing] = useState(false);

  // Mobile docked bottom-sheet state kept in refs to avoid React re-renders during drag/glide.
  const sheetProgressRef = useRef<number>(
    detailSheetMetrics(typeof window !== 'undefined' ? window.innerHeight : 740).defaultProgress,
  );
  const sheetModeRef = useRef<'settled' | 'dragging' | 'gliding'>('settled');
  const sheetGestureRef = useRef<SheetGesture | null>(null);
  const sheetRafRef = useRef<number | null>(null);
  const sheetMaxLiftRef = useRef(0);
  const sheetMotionNotifiedRef = useRef(false);
  const sheetPositionRef = useRef(sheetPosition);
  const sheetBeforeLockRef = useRef<number | null>(null);
  const sheetCoversRef = useRef(false);
  const sheetCustomHeightRef = useRef(false);
  const sheetCallbacksRef = useRef({
    onSheetPositionChange,
    onSheetCoversHeaderChange,
    onSheetMotionChange,
  });
  sheetCallbacksRef.current = {
    onSheetPositionChange,
    onSheetCoversHeaderChange,
    onSheetMotionChange,
  };

  const getPanel = () =>
    anchor.current?.querySelector<HTMLElement>(':scope > .detail-panel') ?? null;
  const getComposer = () =>
    anchor.current?.querySelector<HTMLElement>('.xhs-bottom-composer') ?? null;
  const getFeedPane = () =>
    anchor.current?.querySelector<HTMLElement>('.xhs-feed-pane') ?? null;
  const getBody = () =>
    anchor.current?.querySelector<HTMLElement>('.detail-unified-body') ?? null;

  const cancelSheetFrame = useCallback(() => {
    if (sheetRafRef.current !== null) {
      cancelAnimationFrame(sheetRafRef.current);
      sheetRafRef.current = null;
    }
  }, []);

  const notifySheetMotion = useCallback((moving: boolean) => {
    if (sheetMotionNotifiedRef.current === moving) return;
    sheetMotionNotifiedRef.current = moving;
    sheetCallbacksRef.current.onSheetMotionChange?.(moving);
  }, []);

  const applyGpuOffset = useCallback((offsetPx: number, maxComposerLift: number) => {
    const panel = getPanel();
    const composer = getComposer();
    const y = Math.max(0, Math.round(offsetPx * 2) / 2);
    if (panel) panel.style.transform = `translate3d(0, ${y}px, 0)`;
    if (composer) {
      const lift = Math.min(y, maxComposerLift);
      composer.style.transform = lift > 0 ? `translate3d(0, ${-lift}px, 0)` : 'translate3d(0, 0, 0)';
    }
  }, []);

  const enterGpuMotion = useCallback(
    (fullHeight: number, travel: number, progress: number) => {
      const panel = getPanel();
      if (!panel) return 0;
      if (sheetModeRef.current !== 'settled') return sheetMaxLiftRef.current;

      const currentOffset = Math.max(0, Math.round(progress * travel));
      const body = getBody();
      const composer = getComposer();
      const feedPane = getFeedPane();
      const currentVisibleHeight = Math.round(fullHeight - currentOffset);
      const headerChrome = body ? Math.max(0, currentVisibleHeight - body.clientHeight) : 112;
      const fullBodyHeight = Math.max(0, fullHeight - headerChrome);
      const composerHeight = composer?.offsetHeight || 56;
      const maxComposerLift = Math.max(0, fullBodyHeight - composerHeight);
      sheetMaxLiftRef.current = maxComposerLift;

      anchor.current?.classList.add('is-sheet-moving');
      panel.style.transition = 'none';
      panel.style.height = `${fullHeight}px`;
      if (feedPane && currentOffset > 0) {
        feedPane.style.paddingBottom = `${14 + currentOffset}px`;
      }
      applyGpuOffset(currentOffset, maxComposerLift);
      notifySheetMotion(true);
      return maxComposerLift;
    },
    [applyGpuOffset, notifySheetMotion],
  );

  const commitSheetSettled = useCallback(
    (progress: number, fullHeight: number, travel: number, locked = false) => {
      cancelSheetFrame();
      const clamped = clampSheetProgress(progress);
      const expanded = clamped <= DETAIL_SHEET_EXPANDED_PROGRESS;
      const collapsed = !locked && (1 - clamped) * travel <= 4;
      const position = collapsed ? 'collapsed' : expanded ? 'expanded' : 'default';
      const coversHeader = clamped <= DETAIL_SHEET_COVERS_HEADER_PROGRESS;

      sheetProgressRef.current = collapsed ? 1 : expanded ? 0 : clamped;
      sheetModeRef.current = 'settled';
      sheetGestureRef.current = null;
      sheetCustomHeightRef.current = position === 'default';

      const panel = getPanel();
      const composer = getComposer();
      const feedPane = getFeedPane();
      anchor.current?.classList.remove('is-sheet-moving');
      anchor.current?.classList.toggle('is-sheet-collapsed', collapsed);
      if (feedPane) feedPane.style.removeProperty('padding-bottom');
      if (composer) composer.style.removeProperty('transform');
      if (panel) {
        panel.style.removeProperty('transform');
        panel.style.removeProperty('transition');
        if (!sheetCustomHeightRef.current) {
          panel.style.removeProperty('height');
        } else {
          panel.style.height = `${Math.round(fullHeight - clamped * travel)}px`;
        }
      }

      if (!locked && position !== sheetPositionRef.current) {
        sheetPositionRef.current = position;
        sheetCallbacksRef.current.onSheetPositionChange?.(position);
      }
      if (coversHeader !== sheetCoversRef.current) {
        sheetCoversRef.current = coversHeader;
        sheetCallbacksRef.current.onSheetCoversHeaderChange?.(coversHeader);
      }
      notifySheetMotion(false);
    },
    [cancelSheetFrame, notifySheetMotion],
  );

  const glideSheetTo = useCallback(
    (targetProgress: number, durationMs: number, fullHeight: number, travel: number) => {
      cancelSheetFrame();
      const startProgress = sheetProgressRef.current;
      const target = clampSheetProgress(targetProgress);
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reducedMotion || durationMs <= 0 || Math.abs(target - startProgress) * travel < 1.5) {
        commitSheetSettled(target, fullHeight, travel);
        return;
      }

      const maxComposerLift = enterGpuMotion(fullHeight, travel, startProgress);
      sheetModeRef.current = 'gliding';
      const startedAt = performance.now();

      const step = (now: number) => {
        const rawT = Math.min(1, (now - startedAt) / durationMs);
        const eased = easeOutDecelerate(rawT);
        const next = startProgress + (target - startProgress) * eased;
        sheetProgressRef.current = next;
        applyGpuOffset(next * travel, maxComposerLift);
        if (rawT < 1) {
          sheetRafRef.current = requestAnimationFrame(step);
        } else {
          sheetRafRef.current = null;
          commitSheetSettled(target, fullHeight, travel);
        }
      };

      sheetRafRef.current = requestAnimationFrame(step);
    },
    [applyGpuOffset, cancelSheetFrame, commitSheetSettled, enterGpuMotion],
  );

  const place = useCallback(
    (next: Position) => {
      const element = anchor.current;
      const parent = element?.parentElement;
      if (!element || !parent || docked) return;
      const margin = 12;
      const bounded = {
        x: Math.max(margin, Math.min(next.x, parent.clientWidth - element.offsetWidth - margin)),
        y: Math.max(margin, Math.min(next.y, parent.clientHeight - element.offsetHeight - margin)),
      };
      currentPosition.current = bounded;
      setPosition((previous) =>
        previous?.x === bounded.x && previous.y === bounded.y ? previous : bounded,
      );
    },
    [docked],
  );

  const fit = useCallback(() => {
    const element = anchor.current;
    const parent = element?.parentElement;
    if (!element || !parent || docked) return;
    element.style.setProperty(
      '--detail-panel-max-height',
      `${Math.max(0, parent.clientHeight - 24)}px`,
    );
    if (moved.current && currentPosition.current) {
      place(currentPosition.current);
      return;
    }
    const compact = window.matchMedia('(max-width: 700px)').matches;
    place({
      x: parent.clientWidth - element.offsetWidth - (compact ? 16 : 64),
      y: Math.round((parent.clientHeight - element.offsetHeight) / 2),
    });
  }, [docked, place]);

  // Reset mobile sheet geometry when switching stalls or toggling docked mode.
  useLayoutEffect(() => {
    sheetBeforeLockRef.current = null;
    if (!docked) {
      cancelSheetFrame();
      sheetModeRef.current = 'settled';
      sheetGestureRef.current = null;
      sheetCustomHeightRef.current = false;
      anchor.current?.classList.remove('is-sheet-moving', 'is-sheet-collapsed');
      const panel = getPanel();
      const composer = getComposer();
      const feedPane = getFeedPane();
      if (panel) {
        panel.style.removeProperty('height');
        panel.style.removeProperty('transform');
        panel.style.removeProperty('transition');
      }
      if (composer) composer.style.removeProperty('transform');
      if (feedPane) feedPane.style.removeProperty('padding-bottom');
      notifySheetMotion(false);
      if (sheetCoversRef.current) {
        sheetCoversRef.current = false;
        sheetCallbacksRef.current.onSheetCoversHeaderChange?.(false);
      }
      return;
    }

    const metrics = getSheetMetrics(getPanel());
    cancelSheetFrame();
    sheetModeRef.current = 'settled';
    sheetGestureRef.current = null;
    sheetCustomHeightRef.current = false;
    const collapsed = sheetPosition === 'collapsed';
    sheetProgressRef.current = collapsed ? 1 : sheetPosition === 'expanded' ? 0 : metrics.defaultProgress;
    sheetPositionRef.current = sheetPosition;
    anchor.current?.classList.toggle('is-sheet-collapsed', collapsed);
    const covers = sheetProgressRef.current <= DETAIL_SHEET_COVERS_HEADER_PROGRESS;
    if (covers !== sheetCoversRef.current) {
      sheetCoversRef.current = covers;
      sheetCallbacksRef.current.onSheetCoversHeaderChange?.(covers);
    }
    anchor.current?.classList.remove('is-sheet-moving');
    const panel = getPanel();
    const composer = getComposer();
    const feedPane = getFeedPane();
    if (panel) {
      panel.style.removeProperty('height');
      panel.style.removeProperty('transform');
      panel.style.removeProperty('transition');
    }
    if (composer) composer.style.removeProperty('transform');
    if (feedPane) feedPane.style.removeProperty('padding-bottom');
    notifySheetMotion(false);
  }, [docked, sheetResetKey, cancelSheetFrame, notifySheetMotion]);

  useLayoutEffect(() => {
    if (!docked) return;
    const metrics = getSheetMetrics(getPanel());
    if (sheetLocked) {
      sheetBeforeLockRef.current ??= sheetProgressRef.current;
      commitSheetSettled(0, metrics.fullHeight, metrics.travel, true);
      return;
    }
    const beforeLock = sheetBeforeLockRef.current;
    sheetBeforeLockRef.current = null;
    if (sheetPosition !== sheetPositionRef.current) {
      sheetPositionRef.current = sheetPosition;
      const target = sheetPosition === 'collapsed' ? 1
        : sheetPosition === 'expanded' ? 0 : metrics.defaultProgress;
      glideSheetTo(target, 220, metrics.fullHeight, metrics.travel);
    } else if (beforeLock !== null) {
      commitSheetSettled(beforeLock, metrics.fullHeight, metrics.travel);
    }
  }, [docked, sheetPosition, sheetLocked, commitSheetSettled, glideSheetTo]);

  useEffect(() => {
    return () => {
      cancelSheetFrame();
      notifySheetMotion(false);
    };
  }, [cancelSheetFrame, notifySheetMotion]);

  useLayoutEffect(() => {
    const element = anchor.current;
    const viewport = window.visualViewport;
    if (!docked || !element || !viewport) return;
    let lastHeight = '';
    let lastInset = '';
    const fitViewport = () => {
      if (viewport.scale !== 1) return;
      const nextHeight = `${viewport.height}px`;
      const nextInset = `${Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)}px`;
      if (nextHeight !== lastHeight) {
        lastHeight = nextHeight;
        element.style.setProperty('--detail-viewport-height', nextHeight);
        if (
          sheetModeRef.current === 'settled' &&
          sheetCustomHeightRef.current &&
          !sheetLocked
        ) {
          const panel = getPanel();
          if (panel) {
            const metrics = getSheetMetrics(panel);
            panel.style.height = `${Math.round(metrics.fullHeight - sheetProgressRef.current * metrics.travel)}px`;
          }
        }
      }
      if (nextInset !== lastInset) {
        lastInset = nextInset;
        element.style.setProperty('--detail-keyboard-inset', nextInset);
      }
    };
    fitViewport();
    viewport.addEventListener('resize', fitViewport);
    viewport.addEventListener('scroll', fitViewport);
    return () => {
      viewport.removeEventListener('resize', fitViewport);
      viewport.removeEventListener('scroll', fitViewport);
      element.style.removeProperty('--detail-viewport-height');
      element.style.removeProperty('--detail-keyboard-inset');
    };
  }, [docked, sheetLocked]);

  useLayoutEffect(() => {
    const element = anchor.current;
    const parent = element?.parentElement;
    if (!element || !parent || docked) return;
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(parent);
    observer.observe(element);
    return () => observer.disconnect();
  }, [docked, fit]);

  useLayoutEffect(fit, [children, fit]);

  const startResize = (edge: ResizeEdge) => (event: PointerEvent<HTMLDivElement>) => {
    const element = anchor.current;
    if (docked || event.button !== 0 || !event.isPrimary || !element || !currentPosition.current)
      return;
    event.preventDefault();
    event.stopPropagation();
    resize.current = {
      edge,
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      x: currentPosition.current.x,
      y: currentPosition.current.y,
      width: element.offsetWidth,
      height: element.offsetHeight,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setResizing(true);
  };

  const moveResize = (event: PointerEvent<HTMLDivElement>) => {
    const r = resize.current;
    const parent = anchor.current?.parentElement;
    if (!r || r.pointerId !== event.pointerId || !parent) return;
    event.preventDefault();
    event.stopPropagation();
    const margin = 12;
    const dx = event.clientX - r.clientX;
    const dy = event.clientY - r.clientY;
    const maxW = Math.max(MIN_WIDTH, parent.clientWidth - margin * 2);
    const maxH = Math.max(MIN_HEIGHT, parent.clientHeight - margin * 2);

    let nextX = r.x;
    let nextY = r.y;
    let nextW = r.width;
    let nextH = r.height;

    if (r.edge.includes('e')) {
      nextW = Math.max(MIN_WIDTH, Math.min(r.width + dx, parent.clientWidth - margin - r.x));
    }
    if (r.edge.includes('s')) {
      nextH = Math.max(MIN_HEIGHT, Math.min(r.height + dy, parent.clientHeight - margin - r.y));
    }
    if (r.edge.includes('w')) {
      const right = r.x + r.width;
      const proposedX = Math.max(margin, Math.min(r.x + dx, right - MIN_WIDTH));
      nextX = proposedX;
      nextW = Math.min(maxW, right - proposedX);
    }
    if (r.edge.includes('n')) {
      const bottom = r.y + r.height;
      const proposedY = Math.max(margin, Math.min(r.y + dy, bottom - MIN_HEIGHT));
      nextY = proposedY;
      nextH = Math.min(maxH, bottom - proposedY);
    }

    moved.current = true;
    currentPosition.current = { x: nextX, y: nextY };
    setPosition({ x: nextX, y: nextY });
    setSize({ width: Math.round(nextW), height: Math.round(nextH) });
  };

  const finishResize = (event: PointerEvent<HTMLDivElement>) => {
    if (resize.current?.pointerId !== event.pointerId) return;
    resize.current = null;
    setResizing(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    const target = event.target;
    if (event.button !== 0 || !event.isPrimary || !(target instanceof Element)) return;

    if (docked) {
      if (sheetLocked || sheetGestureRef.current) return;
      const onHandle = !!target.closest('.detail-sheet-handle');
      const onTopBar = !!target.closest('.detail-top');
      if (!onHandle && !onTopBar) return;
      if (!onHandle && target.closest('button, a, input, select, textarea')) return;

      const metrics = getSheetMetrics(getPanel());
      const wasGliding = sheetModeRef.current === 'gliding';
      if (wasGliding) {
        cancelSheetFrame();
        sheetModeRef.current = 'dragging';
      }

      event.currentTarget.setPointerCapture(event.pointerId);
      sheetGestureRef.current = {
        pointerId: event.pointerId,
        originY: event.clientY,
        startProgress: sheetProgressRef.current,
        fullHeight: metrics.fullHeight,
        travel: metrics.travel,
        maxComposerLift: sheetMaxLiftRef.current,
        startedOnHandle: onHandle,
        moved: false,
        samples: [{ position: event.clientY, time: event.timeStamp }],
      };
      return;
    }

    if (
      !target.closest('.detail-top') ||
      target.closest('button, a, input, select, textarea') ||
      !currentPosition.current
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    drag.current = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      ...currentPosition.current,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };

  const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
    const g = sheetGestureRef.current;
    if (g && g.pointerId === event.pointerId) {
      const deltaY = event.clientY - g.originY;
      if (!g.moved) {
        if (Math.abs(deltaY) <= 5) return;
        g.moved = true;
        g.maxComposerLift = enterGpuMotion(g.fullHeight, g.travel, g.startProgress);
        sheetModeRef.current = 'dragging';
      }
      g.samples.push({ position: event.clientY, time: event.timeStamp });
      while (g.samples.length > 2 && event.timeStamp - g.samples[1].time > 100) {
        g.samples.shift();
      }
      const next = clampSheetProgress(g.startProgress + deltaY / g.travel);
      sheetProgressRef.current = next;
      if (sheetRafRef.current === null) {
        sheetRafRef.current = requestAnimationFrame(() => {
          sheetRafRef.current = null;
          applyGpuOffset(sheetProgressRef.current * g.travel, g.maxComposerLift);
        });
      }
      return;
    }

    const origin = drag.current;
    if (!origin || origin.pointerId !== event.pointerId) return;
    event.preventDefault();
    moved.current = true;
    place({
      x: origin.x + event.clientX - origin.clientX,
      y: origin.y + event.clientY - origin.clientY,
    });
  };

  const finishDrag = (event: PointerEvent<HTMLDivElement>) => {
    const g = sheetGestureRef.current;
    if (g && g.pointerId === event.pointerId) {
      sheetGestureRef.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }

      if (event.type !== 'pointerup') {
        if (sheetModeRef.current !== 'settled') {
          commitSheetSettled(sheetProgressRef.current, g.fullHeight, g.travel);
        }
        return;
      }

      if (!g.moved) {
        if (g.startedOnHandle) {
          const metrics = getSheetMetrics(getPanel());
          const tapTarget = sheetProgressRef.current <= 0.08 ? metrics.defaultProgress : 0;
          glideSheetTo(tapTarget, 220, g.fullHeight, g.travel);
        } else if (sheetModeRef.current !== 'settled') {
          commitSheetSettled(sheetProgressRef.current, g.fullHeight, g.travel);
        }
        return;
      }

      cancelSheetFrame();
      const releaseProgress = g.startProgress + (event.clientY - g.originY) / g.travel;
      if (g.startedOnHandle && (releaseProgress - 1) * g.travel > 30) {
        onSheetClose?.();
        return;
      }
      const next = clampSheetProgress(releaseProgress);
      sheetProgressRef.current = next;
      applyGpuOffset(next * g.travel, g.maxComposerLift);

      const motion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? { progress: next, duration: 0 }
        : sheetRelease(
            g.samples,
            { position: event.clientY, time: event.timeStamp },
            next,
            g.travel,
            detailSheetMaxGlide(g.travel),
          );

      if (motion.duration > 0) {
        glideSheetTo(motion.progress, motion.duration, g.fullHeight, g.travel);
      } else {
        commitSheetSettled(motion.progress, g.fullHeight, g.travel);
      }
      return;
    }

    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const moveWithKeyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    if (docked || !(event.target instanceof Element) || !event.target.matches('.detail-top'))
      return;
    const previous = currentPosition.current;
    const step = event.shiftKey ? 32 : 12;
    const directions: Record<string, Position> = {
      ArrowLeft: { x: -step, y: 0 },
      ArrowRight: { x: step, y: 0 },
      ArrowUp: { x: 0, y: -step },
      ArrowDown: { x: 0, y: step },
    };
    const delta = directions[event.key];
    if (!previous || !delta) return;
    event.preventDefault();
    event.stopPropagation();
    moved.current = true;
    place({ x: previous.x + delta.x, y: previous.y + delta.y });
  };

  const edges: ResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

  return (
    <div
      ref={anchor}
      className={`detail-panel-anchor${docked ? ' is-docked' : ''}${dragging ? ' is-dragging' : ''}${resizing ? ' is-resizing' : ''}${size ? ' is-resized' : ''}`}
      style={
        docked
          ? undefined
          : {
              left: position?.x ?? 0,
              top: position?.y ?? 0,
              width: size ? size.width : undefined,
              height: size ? size.height : undefined,
              visibility: position ? 'visible' : 'hidden',
            }
      }
      onPointerDown={startDrag}
      onPointerMove={moveDrag}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onLostPointerCapture={finishDrag}
      onKeyDown={moveWithKeyboard}
    >
      {children}
      {!docked &&
        edges.map((edge) => (
          <div
            key={edge}
            className={`detail-resize-handle is-${edge}`}
            aria-hidden="true"
            onPointerDown={startResize(edge)}
            onPointerMove={moveResize}
            onPointerUp={finishResize}
            onPointerCancel={finishResize}
            onLostPointerCapture={finishResize}
          />
        ))}
    </div>
  );
}
