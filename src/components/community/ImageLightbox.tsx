import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { UiIcon } from '../UiIcon';

export type LightboxImage = {
  src: string;
  alt?: string;
};

type LightboxPayload = {
  images: LightboxImage[];
  index: number;
  origin?: HTMLElement;
};

type Listener = (payload: LightboxPayload) => void;
const listeners = new Set<Listener>();

export function openImageLightbox(images: LightboxImage[], index = 0, origin?: HTMLElement) {
  if (!images.length) return;
  const clamped = Math.max(0, Math.min(index, images.length - 1));
  for (const listener of listeners) listener({ images, index: clamped, origin });
}

export function ImageLightboxHost() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [payload, setPayload] = useState<LightboxPayload | null>(null);
  const [index, setIndex] = useState(0);
  const [scale, setScale] = useState(1);
  const [rotate, setRotate] = useState(0);
  const [pinching, setPinching] = useState(false);
  const points = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ distance: number; scale: number } | null>(null);
  const pinchMoved = useRef(false);

  useEffect(() => {
    const onOpen: Listener = (next) => {
      setPayload(next);
      setIndex(next.index);
      setScale(1);
      setRotate(0);
    };
    listeners.add(onOpen);
    return () => {
      listeners.delete(onOpen);
    };
  }, []);

  const opened = !!payload;
  const origin = payload?.origin;
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !opened) return;
    const previousFocus =
      document.activeElement === document.body ? origin : document.activeElement;
    const ancestorScroll: { element: Element; x: number; y: number }[] = [];
    for (let element = origin ?? previousFocus; element; element = element.parentElement) {
      if (element.scrollHeight > element.clientHeight || element.scrollWidth > element.clientWidth)
        ancestorScroll.push({ element, x: element.scrollLeft, y: element.scrollTop });
    }
    const pageScroll = { left: window.scrollX, top: window.scrollY, behavior: 'instant' } as const;
    const viewport = window.visualViewport;
    function fitViewport() {
      if (!viewport || !dialog) return;
      Object.assign(dialog.style, {
        left: `${viewport.offsetLeft}px`,
        top: `${viewport.offsetTop}px`,
        right: 'auto',
        bottom: 'auto',
        width: `${viewport.width}px`,
        height: `${viewport.height}px`,
      });
    }
    const stopPageGesture = (event: Event) => {
      if (event.cancelable) event.preventDefault();
    };
    const onWheel = (event: WheelEvent) => {
      stopPageGesture(event);
      if (event.deltaY < 0) zoomIn();
      else if (event.deltaY > 0) zoomOut();
    };
    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length > 1 || pinchMoved.current) stopPageGesture(event);
    };
    fitViewport();
    viewport?.addEventListener('resize', fitViewport);
    viewport?.addEventListener('scroll', fitViewport);
    dialog.addEventListener('wheel', onWheel, { passive: false });
    dialog.addEventListener('touchmove', onTouchMove, { passive: false });
    // iOS WebKit 也可能派发原生缩放手势。仅在大图打开期间接管它。
    const safariGestures = ['gesturestart', 'gesturechange', 'gestureend'];
    for (const type of safariGestures)
      document.addEventListener(type, stopPageGesture, { capture: true, passive: false });
    if (!dialog.open) dialog.showModal();
    return () => {
      viewport?.removeEventListener('resize', fitViewport);
      viewport?.removeEventListener('scroll', fitViewport);
      dialog.removeEventListener('wheel', onWheel);
      dialog.removeEventListener('touchmove', onTouchMove);
      for (const type of safariGestures) document.removeEventListener(type, stopPageGesture, true);
      if (dialog.open) dialog.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected)
        previousFocus.focus({ preventScroll: true });
      for (const { element, x, y } of ancestorScroll) {
        if (element.scrollLeft !== x || element.scrollTop !== y)
          element.scrollTo({ left: x, top: y, behavior: 'instant' });
      }
      if (window.scrollX !== pageScroll.left || window.scrollY !== pageScroll.top)
        window.scrollTo(pageScroll);
    };
  }, [opened, origin]);

  const images = payload?.images ?? [];
  const current = images[index];
  const total = images.length;

  const close = () => {
    points.current.clear();
    pinch.current = null;
    pinchMoved.current = false;
    setPinching(false);
    setPayload(null);
  };
  const prev = () => {
    if (total <= 1) return;
    setIndex((i) => (i - 1 + total) % total);
    setScale(1);
    setRotate(0);
  };
  const next = () => {
    if (total <= 1) return;
    setIndex((i) => (i + 1) % total);
    setScale(1);
    setRotate(0);
  };
  const zoomOut = () => setScale((s) => Math.max(0.25, Math.round((s - 0.25) * 100) / 100));
  const zoomIn = () => setScale((s) => Math.min(4, Math.round((s + 0.25) * 100) / 100));
  const resetView = () => {
    setScale(1);
    setRotate(0);
  };
  const rotateRight = () => setRotate((r) => (r + 90) % 360);

  function pinchDistance() {
    const [first, second] = points.current.values();
    return first && second ? Math.hypot(first.x - second.x, first.y - second.y) : 0;
  }
  function onImagePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'touch' || points.current.size >= 2) return;
    if (!points.current.size) pinchMoved.current = false;
    points.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (points.current.size !== 2) return;
    // Capture at the start of a pinch so releasing outside the image also ends it.
    for (const id of points.current.keys()) event.currentTarget.setPointerCapture(id);
    pinch.current = { distance: Math.max(1, pinchDistance()), scale };
    pinchMoved.current = true;
    setPinching(true);
  }
  function onImagePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!points.current.has(event.pointerId)) return;
    points.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch.current) {
      const { distance, scale: initial } = pinch.current;
      setScale(Math.max(0.25, Math.min(4, (initial * pinchDistance()) / distance)));
    }
  }
  function onImagePointerEnd(event: PointerEvent<HTMLDivElement>) {
    if (!points.current.delete(event.pointerId) || points.current.size >= 2) return;
    pinch.current = null;
    setPinching(false);
  }

  const downloadCurrent = () => {
    if (!current) return;
    const link = document.createElement('a');
    link.href = current.src;
    link.download = current.alt ? `${current.alt}.webp` : 'foodmap-photo.webp';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  useEffect(() => {
    if (!payload) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        prev();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        next();
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        zoomIn();
      } else if (event.key === '-') {
        event.preventDefault();
        zoomOut();
      } else if (event.key === '0') {
        event.preventDefault();
        resetView();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <dialog
      ref={dialogRef}
      className="xhs-lightbox"
      aria-label="图片预览"
      onClose={(event) => {
        if (!event.currentTarget.open) close();
      }}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) close();
      }}
    >
      {current && (
        <div
          className={`xhs-lightbox-shell${pinching ? ' is-pinching' : ''}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <button
            type="button"
            className="xhs-lightbox-close"
            aria-label="关闭预览"
            onClick={close}
          >
            <UiIcon name="close" size={20} />
          </button>

          <div
            className="xhs-lightbox-stage"
            onPointerDown={onImagePointerDown}
            onPointerMove={onImagePointerMove}
            onPointerUp={onImagePointerEnd}
            onPointerCancel={onImagePointerEnd}
            onLostPointerCapture={onImagePointerEnd}
            onClick={(e) => {
              if (e.target === e.currentTarget && !pinchMoved.current) close();
            }}
          >
            <img
              src={current.src}
              alt={current.alt || '预览图片'}
              className="xhs-lightbox-img"
              style={{ transform: `scale(${scale}) rotate(${rotate}deg)` }}
              draggable={false}
            />
          </div>

          <div className="xhs-lightbox-toolbar" role="toolbar" aria-label="图片操作">
            <button
              type="button"
              className="xhs-lb-btn"
              aria-label="上一张"
              disabled={total <= 1}
              onClick={prev}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m15 18-6-6 6-6" />
              </svg>
            </button>
            <span className="xhs-lb-counter">
              {index + 1}/{total}
            </span>
            <button
              type="button"
              className="xhs-lb-btn"
              aria-label="下一张"
              disabled={total <= 1}
              onClick={next}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m9 18 6-6-6-6" />
              </svg>
            </button>

            <span className="xhs-lb-divider" aria-hidden="true" />

            <button type="button" className="xhs-lb-btn" aria-label="缩小" onClick={zoomOut}>
              <UiIcon name="minus" size={16} />
            </button>
            <span className="xhs-lb-zoom">{Math.round(scale * 100)}%</span>
            <button type="button" className="xhs-lb-btn" aria-label="放大" onClick={zoomIn}>
              <UiIcon name="plus" size={16} />
            </button>
            <button
              type="button"
              className="xhs-lb-btn"
              aria-label="适应窗口"
              title="还原尺寸"
              onClick={resetView}
            >
              <UiIcon name="expand" size={15} />
            </button>

            <span className="xhs-lb-divider" aria-hidden="true" />

            <button
              type="button"
              className="xhs-lb-btn"
              aria-label="向右旋转"
              title="旋转 90°"
              onClick={rotateRight}
            >
              <UiIcon name="rotate" size={16} />
            </button>
            <button
              type="button"
              className="xhs-lb-btn"
              aria-label="下载图片"
              title="下载原图"
              onClick={downloadCurrent}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 3v12m-5-5 5 5 5-5M4 19h16" />
              </svg>
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
