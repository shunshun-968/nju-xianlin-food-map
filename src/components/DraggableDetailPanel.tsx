import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import './draggable-detail-panel.css';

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

const MIN_WIDTH = 340;
const MIN_HEIGHT = 360;

/** Position the outer shell so the card can keep its own entrance animation. */
export function DraggableDetailPanel({
  children,
  docked = false,
}: {
  children: ReactNode;
  docked?: boolean;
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

  useLayoutEffect(() => {
    const element = anchor.current;
    const viewport = window.visualViewport;
    if (!docked || !element || !viewport) return;
    const fitViewport = () => {
      if (viewport.scale !== 1) return;
      element.style.setProperty('--detail-viewport-height', `${viewport.height}px`);
      element.style.setProperty(
        '--detail-keyboard-inset',
        `${Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)}px`,
      );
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
  }, [docked]);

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
    if (
      docked ||
      event.button !== 0 ||
      !event.isPrimary ||
      !(target instanceof Element) ||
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
