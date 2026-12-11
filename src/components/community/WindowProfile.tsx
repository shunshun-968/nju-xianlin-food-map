import { useEffect, useMemo, useRef, useState } from 'react';
import { ninanHutStall, type NinanMealMode } from '../../data/ninan-hut';
import { southGateCartStall } from '../../data/south-gate-cart';
import { getStallPhotoKeys } from '../../data/window-photos';
import type { Stall } from '../../domain';
import type { InterfaceTheme } from '../../lib/use-interface-theme';
import { NinanMealTabs } from '../NinanHutDetails';
import { UiIcon } from '../UiIcon';
import { windowPhotoUrl } from './window-photo-url';

import { openImageLightbox } from './ImageLightbox';
type DisplayProfile = Pick<
  Stall,
  'id' | 'name' | 'photoKey' | 'photoKeys' | 'offering' | 'tags'
> & {
  dishes: Pick<Stall['dishes'][number], 'name' | 'price' | 'description'>[];
};

export function WindowProfile({
  stall,
  allowPointerLightbox,
  theme = 'day',
  onThemeChange,
  ninanMeal,
  onNinanMealChange,
}: {
  stall: DisplayProfile;
  allowPointerLightbox?: () => boolean;
  theme?: InterfaceTheme;
  onThemeChange?: (theme: InterfaceTheme) => void;
  ninanMeal?: NinanMealMode;
  onNinanMealChange?: (meal: NinanMealMode) => void;
}) {
  const isSouthCart = stall.id === southGateCartStall.id;
  const photoTheme = isSouthCart ? theme : 'day';
  const photoMeal = stall.id === ninanHutStall.id ? ninanMeal : undefined;
  const photoMode = photoMeal ?? photoTheme;
  const night = photoTheme === 'night';
  const photoLabel = isSouthCart ? (night ? '夜市实拍' : '白天实拍') : '窗口实拍图';
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const trackRef = useRef<HTMLDivElement>(null);
  const pressedPhoto = useRef<string | null>(null);
  const [nearby, setNearby] = useState(false);
  const scrollRaf = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (scrollRaf.current !== null) cancelAnimationFrame(scrollRaf.current);
    };
  }, []);

  const photos = useMemo(() => {
    const keys = getStallPhotoKeys(stall.id, stall.photoKey, stall.photoKeys, {
      theme: photoTheme,
      meal: photoMeal,
    });
    const urls: string[] = [];
    for (const key of keys) {
      try {
        const url = windowPhotoUrl(key);
        if (url && !unavailable.includes(url)) urls.push(url);
      } catch {
        // Ignore invalid storage keys
      }
    }
    return urls;
  }, [stall.id, stall.photoKey, stall.photoKeys, photoTheme, photoMeal, unavailable]);

  const total = photos.length;
  const cover = photos[0];
  const safeIndex = total ? Math.min(activeIndex, total - 1) : 0;
  const hasPhotos = total > 0;

  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof IntersectionObserver === 'undefined') {
      setNearby(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setNearby(entry.isIntersecting), {
      rootMargin: '100px 0px',
    });
    observer.observe(track);
    return () => observer.disconnect();
  }, [photoMode, hasPhotos]);

  useEffect(() => {
    setActiveIndex(0);
    if (trackRef.current) trackRef.current.scrollLeft = 0;
  }, [stall.id, photoMode, cover]);

  function goTo(index: number) {
    if (!total) return;
    const next = ((index % total) + total) % total;
    setActiveIndex(next);
    const el = trackRef.current;
    if (el && el.clientWidth > 0) {
      const behavior = Math.abs(next - safeIndex) > 1 ? 'instant' : 'smooth';
      el.scrollTo({ left: next * el.clientWidth, behavior });
    }
  }

  function handleScroll() {
    if (scrollRaf.current !== null) return;
    scrollRaf.current = requestAnimationFrame(() => {
      scrollRaf.current = null;
      const el = trackRef.current;
      if (!el || el.clientWidth <= 0) return;
      const next = Math.round(el.scrollLeft / el.clientWidth);
      if (next >= 0 && next < total) {
        setActiveIndex((prev) => (prev === next ? prev : next));
      }
    });
  }

  const lightboxItems = useMemo(
    () =>
      photos.map((src, idx) => ({
        src,
        alt: total > 1 ? `${stall.name}窗口图片 (${idx + 1}/${total})` : `${stall.name}窗口图片`,
      })),
    [photos, stall.name, total],
  );

  return (
    <section className="window-profile window-profile-photo-only" aria-label="窗口资料">
      {photoMeal && onNinanMealChange && (
        <NinanMealTabs meal={photoMeal} onMealChange={onNinanMealChange} showLabel={false} />
      )}
      {isSouthCart && onThemeChange && (
        <div className="window-photo-mode">
          <span>{photoLabel}</span>
          <button type="button" onClick={() => onThemeChange(night ? 'day' : 'night')}>
            <UiIcon name={night ? 'sun' : 'moon'} size={17} />
            {night ? '切换至白天' : '切换至夜市'}
          </button>
        </div>
      )}
      {total > 0 && (
        <div
          key={photoMode}
          className="window-carousel"
          role="region"
          aria-roledescription="carousel"
          aria-label={`${stall.name}${photoLabel}`}
        >
          <div
            ref={trackRef}
            className="window-carousel-track"
            onScroll={total > 1 ? handleScroll : undefined}
          >
            {photos.map((src, idx) => {
              const adjacent = Math.abs(idx - safeIndex) <= 1;
              return (
                <button
                  key={src}
                  type="button"
                  className="window-carousel-slide"
                  aria-label={`查看大图：${stall.name}${total > 1 ? ` 第 ${idx + 1} 张` : ''}`}
                  onPointerDown={() => {
                    pressedPhoto.current = (allowPointerLightbox?.() ?? true) ? src : null;
                  }}
                  onPointerCancel={() => {
                    pressedPhoto.current = null;
                  }}
                  onClick={(event) => {
                    const intentional = event.detail === 0 || pressedPhoto.current === src;
                    pressedPhoto.current = null;
                    if (intentional) openImageLightbox(lightboxItems, idx, event.currentTarget);
                  }}
                >
                  {nearby && adjacent && (
                    <img
                      fetchPriority={idx === safeIndex ? 'high' : 'low'}
                      decoding="async"
                      src={src}
                      alt={total > 1 ? `${stall.name}窗口图片 ${idx + 1}` : `${stall.name}窗口图片`}
                      onError={() => {
                        setUnavailable((prev) => (prev.includes(src) ? prev : [...prev, src]));
                      }}
                    />
                  )}
                </button>
              );
            })}
          </div>

          {total > 1 && (
            <>
              <div className="window-carousel-counter" aria-live="polite">
                {safeIndex + 1}/{total}
              </div>
              <button
                type="button"
                className="window-carousel-arrow is-prev"
                aria-label="上一张图片"
                onClick={(e) => {
                  e.stopPropagation();
                  goTo(safeIndex - 1);
                }}
              >
                <svg
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M15 18l-6-6 6-6" />
                </svg>
              </button>
              <button
                type="button"
                className="window-carousel-arrow is-next"
                aria-label="下一张图片"
                onClick={(e) => {
                  e.stopPropagation();
                  goTo(safeIndex + 1);
                }}
              >
                <svg
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </button>
              <div className="window-carousel-dots" role="tablist" aria-label="切换窗口图片">
                {photos.map((src, idx) => (
                  <button
                    key={src}
                    type="button"
                    role="tab"
                    aria-selected={idx === safeIndex}
                    aria-label={`第 ${idx + 1} 张图片`}
                    className={
                      idx === safeIndex ? 'window-carousel-dot is-active' : 'window-carousel-dot'
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      goTo(idx);
                    }}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      )}
      {!!stall.tags?.length && (
        <ul className="window-profile-tags" aria-label="窗口标签">
          {stall.tags.map((tag) => (
            <li key={tag}>#{tag}</li>
          ))}
        </ul>
      )}
      {stall.offering && <p className="window-profile-intro">{stall.offering}</p>}
      {stall.dishes.length > 0 && (
        <section className="window-profile-menu" aria-label="菜品与价格">
          <h3>菜品与价格</h3>
          <ul>
            {stall.dishes.map((dish, index) => (
              <li key={`${dish.name}:${index}`}>
                <div>
                  <strong>{dish.name}</strong>
                  {dish.description && <p>{dish.description}</p>}
                </div>
                {dish.price !== null && (
                  <span>
                    ¥
                    {dish.price.toLocaleString('zh-CN', {
                      maximumFractionDigits: 2,
                      useGrouping: false,
                    })}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
