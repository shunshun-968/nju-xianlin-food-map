import { useEffect, useRef, useState } from 'react';
import { UiIcon } from '../UiIcon';

export type LightboxImage = {
  src: string;
  alt?: string;
};

type LightboxPayload = {
  images: LightboxImage[];
  index: number;
};

type Listener = (payload: LightboxPayload) => void;
const listeners = new Set<Listener>();

export function openImageLightbox(images: LightboxImage[], index = 0) {
  if (!images.length) return;
  const clamped = Math.max(0, Math.min(index, images.length - 1));
  for (const listener of listeners) listener({ images, index: clamped });
}

export function ImageLightboxHost() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [payload, setPayload] = useState<LightboxPayload | null>(null);
  const [index, setIndex] = useState(0);
  const [scale, setScale] = useState(1);
  const [rotate, setRotate] = useState(0);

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

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (payload) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [payload]);

  const images = payload?.images ?? [];
  const current = images[index];
  const total = images.length;

  const close = () => setPayload(null);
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
      onClose={() => setPayload(null)}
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
          className="xhs-lightbox-shell"
          onClick={(e) => {
            if (e.target === e.currentTarget) close();
          }}
          onWheel={(e) => {
            e.preventDefault();
            if (e.deltaY < 0) zoomIn();
            else zoomOut();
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
            onClick={(e) => {
              if (e.target === e.currentTarget) close();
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
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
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
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </button>

            <span className="xhs-lb-divider" aria-hidden="true" />

            <button
              type="button"
              className="xhs-lb-btn"
              aria-label="缩小"
              onClick={zoomOut}
            >
              <UiIcon name="minus" size={16} />
            </button>
            <span className="xhs-lb-zoom">{Math.round(scale * 100)}%</span>
            <button
              type="button"
              className="xhs-lb-btn"
              aria-label="放大"
              onClick={zoomIn}
            >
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
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 3v12m-5-5 5 5 5-5M4 19h16" />
              </svg>
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
