import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { getStallPhotoKeys } from '../../data/window-photos';
import { mediaUrl, type Stall } from '../../domain';
import { change, request } from '../../services/community';
import { UiIcon } from '../UiIcon';
import { openImageLightbox } from './ImageLightbox';
import { readTextDraft, saveTextDraft } from './text-draft';

const sourceName = { verified: '已核实', unverified: '待核实', sample: '示例' };
type Dish = { name: string; priceFen: number | null; description: string };
type Profile = {
  id: string;
  active: boolean;
  name: string | null;
  offering: string | null;
  number: string | null;
  photoKey: string | null;
  source: keyof typeof sourceName | null;
  dishes: Dish[];
};

export function WindowProfile({ stall }: { stall: Stall }) {
  const mediaBase = import.meta.env.VITE_MEDIA_BASE_URL || '/media';
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const trackRef = useRef<HTMLDivElement>(null);

  const photos = useMemo(() => {
    const keys = getStallPhotoKeys(stall.id, stall.photoKey, stall.photoKeys);
    const urls: string[] = [];
    for (const key of keys) {
      try {
        const url = mediaUrl(key, mediaBase);
        if (url && !unavailable.includes(url)) urls.push(url);
      } catch {
        // Ignore invalid storage keys
      }
    }
    return urls;
  }, [stall.id, stall.photoKey, stall.photoKeys, mediaBase, unavailable]);

  const total = photos.length;
  const safeIndex = total ? Math.min(activeIndex, total - 1) : 0;

  useEffect(() => {
    setActiveIndex(0);
    if (trackRef.current) trackRef.current.scrollLeft = 0;
  }, [stall.id]);

  function goTo(index: number) {
    if (!total) return;
    const next = ((index % total) + total) % total;
    setActiveIndex(next);
    const el = trackRef.current;
    if (el && el.clientWidth > 0) {
      el.scrollTo({ left: next * el.clientWidth, behavior: 'smooth' });
    }
  }

  function handleScroll() {
    const el = trackRef.current;
    if (!el || el.clientWidth <= 0) return;
    const next = Math.round(el.scrollLeft / el.clientWidth);
    if (next >= 0 && next < total && next !== activeIndex) {
      setActiveIndex(next);
    }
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
    <section className="window-profile window-profile-photo-only" aria-label="窗口图片">
      {total > 0 ? (
        <div className="window-carousel" role="region" aria-roledescription="carousel" aria-label={`${stall.name}窗口实拍图`}>
          <div
            ref={trackRef}
            className="window-carousel-track"
            onScroll={total > 1 ? handleScroll : undefined}
          >
            {photos.map((src, idx) => (
              <button
                key={src}
                type="button"
                className="window-carousel-slide"
                aria-label={`查看大图：${stall.name}${total > 1 ? ` 第 ${idx + 1} 张` : ''}`}
                onClick={() => openImageLightbox(lightboxItems, idx)}
              >
                <img
                  loading={idx === 0 ? 'eager' : 'lazy'}
                  src={src}
                  alt={total > 1 ? `${stall.name}窗口图片 ${idx + 1}` : `${stall.name}窗口图片`}
                  onError={() =>
                    setUnavailable((prev) => (prev.includes(src) ? prev : [...prev, src]))
                  }
                />
              </button>
            ))}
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
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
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
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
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
                    className={idx === safeIndex ? 'window-carousel-dot is-active' : 'window-carousel-dot'}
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
      ) : (
        <div className="window-photo-placeholder">
          <UiIcon name="image" size={28} />
          <span>窗口实拍图片待补充</span>
        </div>
      )}
    </section>
  );
}

export function WindowEditor({ id, draftScope, onPublished }: { id: string; draftScope: string; onPublished: () => void }) {
  const path = `/api/community/stalls/${encodeURIComponent(id)}/profile`;
  const draftKey = `foodmap:window-profile:${draftScope}:${id}`;
  const [profile, setProfile] = useState<Profile | null>(null);
  const [open, setOpen] = useState(false);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setMessage('');
    request<Profile>(path, { signal: controller.signal })
      .then((published) => {
        if (controller.signal.aborted) return;
        const draft = readTextDraft(draftKey);
        try {
          setProfile(draft ? JSON.parse(draft) : published);
        } catch {
          setProfile(published);
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setMessage(error.message);
      });
    return () => controller.abort();
  }, [draftKey, path, open, retry]);

  function updateProfile(next: Profile) {
    setProfile(next);
    saveTextDraft(draftKey, JSON.stringify(next));
  }
  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profile) return;
    setBusy(true);
    setMessage('');
    try {
      const result = await change<Profile>(path, 'PUT', {
        ...profile,
        source: profile.source ?? 'unverified',
      });
      setProfile(result);
      saveTextDraft(draftKey, null);
      onPublished();
      setMessage('窗口资料已发布。');
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function updateDish(index: number, patch: Partial<Dish>) {
    if (!profile) return;
    updateProfile({
      ...profile,
      dishes: profile.dishes.map((dish, i) => (i === index ? { ...dish, ...patch } : dish)),
    });
  }
  return (
    <section className="window-editor">
      <button aria-expanded={open} onClick={() => setOpen(!open)}>
        维护窗口资料
      </button>
      {open && !profile && !message && <p>加载资料中…</p>}
      {open && profile && (
        <form onSubmit={publish}>
          <label>
            名称{' '}
            <input
              value={profile.name ?? ''}
              maxLength={120}
              onChange={(e) => updateProfile({ ...profile, name: e.target.value })}
            />
          </label>
          <label>
            编号{' '}
            <input
              value={profile.number ?? ''}
              maxLength={24}
              onChange={(e) => updateProfile({ ...profile, number: e.target.value })}
            />
          </label>
          <label>
            售卖内容{' '}
            <textarea
              value={profile.offering ?? ''}
              maxLength={500}
              onChange={(e) => updateProfile({ ...profile, offering: e.target.value })}
            />
          </label>
          <label>
            官方图片路径{' '}
            <input
              placeholder="official/文件名.webp"
              value={profile.photoKey ?? ''}
              maxLength={100}
              onChange={(e) => updateProfile({ ...profile, photoKey: e.target.value })}
            />
          </label>
          <label>
            资料状态{' '}
            <select
              value={profile.source ?? 'unverified'}
              onChange={(e) =>
                updateProfile({ ...profile, source: e.target.value as Profile['source'] })
              }
            >
              {Object.entries(sourceName).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={profile.active}
              onChange={(e) => updateProfile({ ...profile, active: e.target.checked })}
            />{' '}
            窗口在线
          </label>
          {profile.dishes.map((dish, index) => (
            <fieldset key={index}>
              <legend>菜品 {index + 1}</legend>
              <label>
                名称{' '}
                <input
                  required
                  value={dish.name}
                  maxLength={100}
                  onChange={(e) => updateDish(index, { name: e.target.value })}
                />
              </label>
              <label>
                价格（元）{' '}
                <input
                  type="number"
                  min="0"
                  max="10000"
                  step="0.01"
                  value={dish.priceFen === null ? '' : dish.priceFen / 100}
                  onChange={(e) =>
                    updateDish(index, {
                      priceFen:
                        e.target.value === '' ? null : Math.round(Number(e.target.value) * 100),
                    })
                  }
                />
              </label>
              <label>
                说明{' '}
                <input
                  value={dish.description}
                  maxLength={500}
                  onChange={(e) => updateDish(index, { description: e.target.value })}
                />
              </label>
              <button
                type="button"
                onClick={() =>
                  updateProfile({ ...profile, dishes: profile.dishes.filter((_, i) => i !== index) })
                }
              >
                移除菜品
              </button>
            </fieldset>
          ))}
          <button
            type="button"
            onClick={() =>
              updateProfile({
                ...profile,
                dishes: [...profile.dishes, { name: '', description: '', priceFen: null }],
              })
            }
          >
            添加菜品
          </button>
          <button disabled={busy}>发布资料</button>
        </form>
      )}
      {open && message && (
        <p role="status">
          {message} {!profile && <button onClick={() => setRetry((n) => n + 1)}>重试</button>}
        </p>
      )}
    </section>
  );
}
