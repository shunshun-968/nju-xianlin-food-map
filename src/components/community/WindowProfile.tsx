import { useEffect, useState, type FormEvent } from 'react';
import { mediaUrl, type Stall } from '../../domain';
import { change, request } from '../../services/community';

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
  const photo = mediaUrl(stall.photoKey, import.meta.env.VITE_MEDIA_BASE_URL || '/media');
  const [unavailablePhoto, setUnavailablePhoto] = useState<string | null>(null);
  return (
    <section className="window-profile" aria-label="官方窗口资料">
      <p>
        <small>{sourceName[stall.profile?.source ?? 'unverified']}</small> 窗口编号{' '}
        {stall.profile?.number ?? '待补充'}
      </p>
      <h3>售卖内容</h3>
      <p>{stall.category || '待补充'}</p>
      <h3>菜品与价格</h3>
      {stall.dishes.length ? (
        stall.dishes.map((dish, index) => (
          <div className="dish" key={`${dish.name}:${index}`}>
            <span>
              <strong>{dish.name}</strong>
              <small>{dish.description}</small>
            </span>
            <b>{dish.price === null ? '待补充' : `¥${dish.price}`}</b>
          </div>
        ))
      ) : (
        <p>待补充</p>
      )}
      <h3>官方图片</h3>
      {photo && photo !== unavailablePhoto ? (
        <img
          loading="lazy"
          src={photo}
          alt={`${stall.name}官方图片`}
          onError={() => setUnavailablePhoto(photo)}
        />
      ) : (
        <p>待补充</p>
      )}
    </section>
  );
}

export function WindowEditor({ id, onPublished }: { id: string; onPublished: () => void }) {
  const path = `/api/community/stalls/${encodeURIComponent(id)}/profile`;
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
      .then(setProfile)
      .catch((error) => {
        if (!controller.signal.aborted) setMessage(error.message);
      });
    return () => controller.abort();
  }, [path, open, retry]);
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
      onPublished();
      setMessage('窗口资料已发布。');
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function updateDish(index: number, patch: Partial<Dish>) {
    setProfile(
      (value) =>
        value && {
          ...value,
          dishes: value.dishes.map((dish, i) => (i === index ? { ...dish, ...patch } : dish)),
        },
    );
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
              onChange={(e) => setProfile({ ...profile, name: e.target.value })}
            />
          </label>
          <label>
            编号{' '}
            <input
              value={profile.number ?? ''}
              maxLength={24}
              onChange={(e) => setProfile({ ...profile, number: e.target.value })}
            />
          </label>
          <label>
            售卖内容{' '}
            <textarea
              value={profile.offering ?? ''}
              maxLength={500}
              onChange={(e) => setProfile({ ...profile, offering: e.target.value })}
            />
          </label>
          <label>
            官方图片路径{' '}
            <input
              placeholder="official/文件名.webp"
              value={profile.photoKey ?? ''}
              maxLength={100}
              onChange={(e) => setProfile({ ...profile, photoKey: e.target.value })}
            />
          </label>
          <label>
            资料状态{' '}
            <select
              value={profile.source ?? 'unverified'}
              onChange={(e) =>
                setProfile({ ...profile, source: e.target.value as Profile['source'] })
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
              onChange={(e) => setProfile({ ...profile, active: e.target.checked })}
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
                  setProfile({ ...profile, dishes: profile.dishes.filter((_, i) => i !== index) })
                }
              >
                移除菜品
              </button>
            </fieldset>
          ))}
          <button
            type="button"
            onClick={() =>
              setProfile({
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
