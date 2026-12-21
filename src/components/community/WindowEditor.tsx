import { useEffect, useRef, useState, type FormEvent } from 'react';
import { change, request } from '../../services/community';
import { UiIcon } from '../UiIcon';
import { openImageLightbox } from './ImageLightbox';
import { WindowProfile } from './WindowProfile';
import { windowPhotoUrl } from './window-photo-url';

const sourceNames = { verified: '已核实', unverified: '待核实', sample: '示例' };
const photoLimit = 12;
const commonTags = ['早餐', '午餐', '晚餐', '夜宵', '清真', '教工可吃'];
type Dish = { name: string; priceFen: number | null; description: string };
export type WindowDraft = {
  id: string;
  active: boolean;
  name: string | null;
  offering: string | null;
  number: string | null;
  photoKey: string | null;
  photoKeys: string[];
  source: keyof typeof sourceNames | null;
  revision: string | null;
  tags: string[];
  dishes: Dish[];
};

const draftStorageKey = (draftScope: string, id: string) =>
  `foodmap:window-profile:${draftScope}:${id}`;

function storedDraft(key: string) {
  return localStorage.getItem(key) ?? sessionStorage.getItem(key);
}

export function hasWindowDraft(draftScope: string, id: string) {
  try {
    return !!storedDraft(draftStorageKey(draftScope, id));
  } catch {
    return false;
  }
}

function readDraft(key: string, published: WindowDraft) {
  try {
    const saved = storedDraft(key);
    if (saved) {
      const draft = JSON.parse(saved) as WindowDraft;
      if (draft.id === published.id && Array.isArray(draft.dishes)) {
        return {
          ...published,
          ...draft,
          photoKeys: draft.photoKeys ?? (draft.photoKey ? [draft.photoKey] : published.photoKeys),
        };
      }
    }
  } catch {
    // A missing or unreadable draft leaves the published version available.
  }
  return null;
}

function storeDraft(key: string, draft: WindowDraft | null) {
  try {
    if (draft) localStorage.setItem(key, JSON.stringify(draft));
    else localStorage.removeItem(key);
    sessionStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function WindowEditor({
  id,
  location,
  draftScope,
  writes,
  onBusy,
  onDraftState,
  onPublished,
}: {
  id: string;
  location: string;
  draftScope: string;
  writes: boolean;
  onBusy: (busy: boolean) => void;
  onDraftState: (dirty: boolean) => void;
  onPublished: (profile: WindowDraft) => void;
}) {
  const path = `/api/community/stalls/${encodeURIComponent(id)}/profile`;
  const photosPath = `/api/community/admin/stalls/${encodeURIComponent(id)}/photos`;
  const draftKey = draftStorageKey(draftScope, id);
  const [published, setPublished] = useState<WindowDraft | null>(null);
  const [profile, setProfile] = useState<WindowDraft | null>(null);
  const [staged, setStaged] = useState<string[]>([]);
  const [retry, setRetry] = useState(0);
  const [task, setTask] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [preview, setPreview] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const autosave = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(autosave.current), []);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    Promise.all([
      request<WindowDraft>(path, { signal: controller.signal }),
      request<{ photoKeys: string[] }>(photosPath, { signal: controller.signal }),
    ])
      .then(([live, uploads]) => {
        if (controller.signal.aborted) return;
        const saved = readDraft(draftKey, live);
        const draft = saved ?? live;
        const recovered = uploads.photoKeys.filter((key) => !draft.photoKeys.includes(key));
        const kept = draft.photoKeys.filter(
          (key) =>
            !key.startsWith('official-upload/') ||
            live.photoKeys.includes(key) ||
            uploads.photoKeys.includes(key),
        );
        const photoKeys = [...kept, ...recovered].slice(0, photoLimit);
        setPublished(live);
        setStaged(uploads.photoKeys);
        setProfile({ ...draft, photoKeys });
        if (saved || recovered.length) setNotice('已恢复草稿。');
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause.message);
      });
    return () => controller.abort();
  }, [draftKey, path, photosPath, retry]);

  function update(next: WindowDraft) {
    setProfile(next);
    setNotice('');
    setError('');
    onDraftState(true);
    window.clearTimeout(autosave.current);
    autosave.current = window.setTimeout(() => {
      if (storeDraft(draftKey, next)) onDraftState(false);
      else setNotice('浏览器无法保存草稿。');
    }, 650);
  }

  async function work(label: string, action: () => Promise<void>) {
    setTask(label);
    onBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setTask('');
      onBusy(false);
    }
  }

  if (!profile || !published) {
    return error ? (
      <p role="alert">
        {error}{' '}
        <button type="button" onClick={() => setRetry((n) => n + 1)}>
          重试
        </button>
      </p>
    ) : (
      <p role="status">加载窗口资料…</p>
    );
  }

  const draft = profile;
  const busy = !!task;
  const stale = draft.revision !== published.revision;
  const editable = writes && !busy;
  const photoUrls = draft.photoKeys.map((key) => windowPhotoUrl(key) ?? '');

  function upload(files: File[]) {
    if (!files.length || !editable) return;
    if (files.length + draft.photoKeys.length > photoLimit) {
      setError('每个窗口最多发布 12 张官方图片。');
      return;
    }
    if (files.reduce((sum, file) => sum + file.size, 0) > 8 * 1024 * 1024) {
      setError('单次选择的图片合计不能超过 8 MB。请分批上传。');
      return;
    }
    const body = new FormData();
    files.forEach((file) => body.append('photos', file));
    void work('正在上传…', async () => {
      const { photoKeys } = await request<{ photoKeys: string[] }>(photosPath, {
        method: 'POST',
        body,
      });
      setStaged((keys) => [...keys, ...photoKeys]);
      update({ ...draft, photoKeys: [...draft.photoKeys, ...photoKeys] });
    });
  }

  function swapPhoto(index: number, step: number) {
    const photoKeys = [...draft.photoKeys];
    [photoKeys[index], photoKeys[index + step]] = [photoKeys[index + step], photoKeys[index]];
    update({ ...draft, photoKeys });
  }

  const deleteStaged = (key: string) =>
    change(`${photosPath}/${key.slice('official-upload/'.length, -'.webp'.length)}`, 'DELETE');
  function removePhoto(key: string) {
    const next = { ...draft, photoKeys: draft.photoKeys.filter((photo) => photo !== key) };
    if (!staged.includes(key)) {
      update(next);
      return;
    }
    void work('正在移除…', async () => {
      await deleteStaged(key);
      setStaged((keys) => keys.filter((photo) => photo !== key));
      update(next);
    });
  }

  function save() {
    window.clearTimeout(autosave.current);
    const saved = storeDraft(draftKey, draft);
    onDraftState(!saved);
    setNotice(saved ? '草稿已保存。' : '浏览器无法保存草稿。');
  }

  function clearDraft() {
    window.clearTimeout(autosave.current);
    storeDraft(draftKey, null);
    onDraftState(false);
  }

  function reset() {
    if (!window.confirm('清除草稿并载入最新发布的窗口资料？')) return;
    void work('正在重置…', async () => {
      const [live, uploads] = await Promise.all([
        request<WindowDraft>(path),
        request<{ photoKeys: string[] }>(photosPath),
      ]);
      if (writes) await Promise.all(uploads.photoKeys.map(deleteStaged));
      setPublished(live);
      setProfile(live);
      setStaged([]);
      clearDraft();
      setNotice('已载入发布版本。');
    });
  }

  function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable || stale) return;
    const invalidDish = draft.dishes.some(
      ({ name, priceFen }) =>
        !name.trim() ||
        (priceFen !== null &&
          (!Number.isInteger(priceFen) || priceFen < 0 || priceFen > 1_000_000)),
    );
    if (invalidDish) {
      setMenuOpen(true);
      setError('请检查菜名和价格。');
      return;
    }
    void work('正在发布…', async () => {
      const result = await change<WindowDraft>(path, 'PUT', {
        ...draft,
        source: draft.source ?? 'unverified',
      });
      setPublished(result);
      setProfile(result);
      setStaged((keys) => keys.filter((key) => !result.photoKeys.includes(key)));
      clearDraft();
      onPublished(result);
      setNotice('窗口资料已发布。');
    });
  }

  function updateDish(index: number, patch: Partial<Dish>) {
    update({
      ...draft,
      dishes: draft.dishes.map((dish, i) => (i === index ? { ...dish, ...patch } : dish)),
    });
  }

  return (
    <form className="xhs-window-editor" onSubmit={publish} noValidate>
      <div className="xhs-editor-top">
        <strong>{preview ? '学生视角预览' : '编辑窗口图文'}</strong>
        <div>
          <button type="button" aria-pressed={preview} onClick={() => setPreview(!preview)}>
            <UiIcon name="eye" size={16} /> {preview ? '返回编辑' : '预览'}
          </button>
          <button type="button" disabled={busy} onClick={save}>
            存草稿
          </button>
        </div>
      </div>
      {preview ? (
        <article className="xhs-student-preview is-docked" aria-label="学生视角预览">
          <h3>{draft.name?.trim() || '待补充'}</h3>
          <small>{location}</small>
          <WindowProfile
            stall={{
              id: draft.id,
              name: draft.name?.trim() || '待补充',
              photoKey: null,
              photoKeys: draft.photoKeys,
              offering: draft.offering,
              tags: draft.tags,
              dishes: draft.dishes
                .filter((dish) => dish.name.trim())
                .map(({ name, priceFen, description }) => ({
                  name,
                  price: priceFen === null ? null : priceFen / 100,
                  description,
                })),
            }}
          />
        </article>
      ) : (
        <>
          <div className="xhs-editor-photos" aria-label="官方图片">
            {draft.photoKeys.map((key, index) => (
              <div className="xhs-editor-photo" key={key}>
                <button
                  className="xhs-editor-photo-preview"
                  type="button"
                  aria-label={`查看第 ${index + 1} 张图`}
                  onClick={(event) =>
                    openImageLightbox(
                      photoUrls.map((src) => ({ src, alt: '窗口实拍' })),
                      index,
                      event.currentTarget,
                    )
                  }
                >
                  <img src={photoUrls[index]} alt={`窗口实拍 ${index + 1}`} />
                </button>
                {index === 0 && <span className="xhs-editor-cover">封面</span>}
                <button
                  className="xhs-editor-photo-remove"
                  type="button"
                  disabled={!editable}
                  aria-label={`删除第 ${index + 1} 张图`}
                  onClick={() => removePhoto(key)}
                >
                  <UiIcon name="close" size={15} />
                </button>
                <div className="xhs-editor-photo-order">
                  <button
                    type="button"
                    disabled={!editable || index === 0}
                    aria-label={`第 ${index + 1} 张图左移`}
                    onClick={() => swapPhoto(index, -1)}
                  >
                    <UiIcon name="arrow-left" size={16} />
                  </button>
                  <button
                    type="button"
                    disabled={!editable || index === draft.photoKeys.length - 1}
                    aria-label={`第 ${index + 1} 张图右移`}
                    onClick={() => swapPhoto(index, 1)}
                  >
                    <UiIcon name="arrow-right" size={16} />
                  </button>
                </div>
              </div>
            ))}
            <input
              ref={input}
              type="file"
              hidden
              multiple
              accept="image/jpeg,image/png,image/webp"
              onChange={(event) => {
                upload(Array.from(event.currentTarget.files ?? []));
                event.currentTarget.value = '';
              }}
            />
            <button
              className="xhs-editor-add-photo"
              type="button"
              disabled={!editable || draft.photoKeys.length >= photoLimit}
              onClick={() => input.current?.click()}
            >
              <UiIcon name="plus" size={26} /> 添加图片
            </button>
          </div>
          <div className="xhs-editor-copy">
            <div>
              <input
                className="xhs-editor-title"
                aria-label="窗口名称"
                placeholder="输入窗口名称"
                maxLength={120}
                disabled={!editable}
                value={draft.name ?? ''}
                onChange={(e) => update({ ...draft, name: e.target.value })}
              />
              <input
                className="xhs-editor-number"
                aria-label="窗口编号"
                placeholder="08号"
                maxLength={24}
                disabled={!editable}
                value={draft.number ?? ''}
                onChange={(e) => update({ ...draft, number: e.target.value })}
              />
            </div>
            <textarea
              aria-label="窗口介绍"
              placeholder="写下主营菜品、口味特色或营业时间…"
              maxLength={500}
              rows={5}
              disabled={!editable}
              value={draft.offering ?? ''}
              onChange={(e) => update({ ...draft, offering: e.target.value })}
            />
          </div>
          <div className="xhs-choice-pills xhs-window-tag-picker" aria-label="窗口话题">
            {commonTags.map((tag) => (
              <button
                key={tag}
                type="button"
                disabled={!editable}
                aria-pressed={draft.tags.includes(tag)}
                onClick={() =>
                  update({
                    ...draft,
                    tags: draft.tags.includes(tag)
                      ? draft.tags.filter((item) => item !== tag)
                      : [...draft.tags, tag],
                  })
                }
              >
                #{tag}
              </button>
            ))}
          </div>
          <div className="xhs-editor-settings">
            <div className="xhs-editor-row">
              <span>
                <UiIcon name="pin" size={19} /> 位置
              </span>
              <span>{location}</span>
            </div>
            <button
              type="button"
              className="xhs-editor-row"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(!menuOpen)}
            >
              <span>
                <UiIcon name="layers" size={19} /> 菜品与价格
              </span>
              <span>
                已添加 {draft.dishes.length} 道菜 <UiIcon name="chevron-right" size={16} />
              </span>
            </button>
            {menuOpen && (
              <div className="xhs-editor-menu">
                {draft.dishes.map((dish, index) => (
                  <fieldset key={index} disabled={!editable}>
                    <legend>菜品 {index + 1}</legend>
                    <input
                      aria-label={`菜品 ${index + 1} 名称`}
                      placeholder="菜名"
                      maxLength={100}
                      value={dish.name}
                      onChange={(e) => updateDish(index, { name: e.target.value })}
                    />
                    <input
                      aria-label={`菜品 ${index + 1} 价格（元）`}
                      placeholder="价格（元）"
                      type="number"
                      min="0"
                      max="10000"
                      step="0.01"
                      value={dish.priceFen === null ? '' : dish.priceFen / 100}
                      onChange={(e) =>
                        updateDish(index, {
                          priceFen:
                            e.target.value === '' ? null : Math.round(e.target.valueAsNumber * 100),
                        })
                      }
                    />
                    <input
                      aria-label={`菜品 ${index + 1} 说明`}
                      placeholder="说明"
                      maxLength={500}
                      value={dish.description}
                      onChange={(e) => updateDish(index, { description: e.target.value })}
                    />
                    <button
                      type="button"
                      aria-label={`删除菜品 ${index + 1}`}
                      onClick={() =>
                        update({ ...draft, dishes: draft.dishes.filter((_, i) => i !== index) })
                      }
                    >
                      <UiIcon name="close" size={16} />
                    </button>
                  </fieldset>
                ))}
                <button
                  type="button"
                  disabled={!editable || draft.dishes.length >= 100}
                  onClick={() =>
                    update({
                      ...draft,
                      dishes: [...draft.dishes, { name: '', priceFen: null, description: '' }],
                    })
                  }
                >
                  <UiIcon name="plus" size={16} /> 添加菜品
                </button>
              </div>
            )}
            <label className="xhs-editor-row">
              <span>
                <UiIcon name={draft.active ? 'eye' : 'eye-off'} size={19} /> 上线状态
              </span>
              <select
                value={String(draft.active)}
                disabled={!editable}
                onChange={(e) => update({ ...draft, active: e.target.value === 'true' })}
              >
                <option value="true">公开可见（在线）</option>
                <option value="false">暂时下线</option>
              </select>
            </label>
            <label className="xhs-editor-row">
              <span>
                <UiIcon name="star" size={19} /> 资料状态
              </span>
              <select
                value={draft.source ?? 'unverified'}
                disabled={!editable}
                onChange={(e) =>
                  update({ ...draft, source: e.target.value as WindowDraft['source'] })
                }
              >
                {Object.entries(sourceNames).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </>
      )}
      <footer className="xhs-editor-footer">
        {error && (
          <p className="community-error" role="alert">
            {error}
          </p>
        )}
        <p role="status">
          {task ||
            notice ||
            (stale
              ? '草稿基于旧版本。重置后可编辑最新资料。'
              : !writes
                ? '当前处于只读模式。'
                : '')}
        </p>
        <div>
          <button type="button" disabled={busy} onClick={save}>
            存草稿
          </button>
          <button type="button" disabled={busy} onClick={reset}>
            重置
          </button>
          <button className="xhs-admin-primary" type="submit" disabled={!editable || stale}>
            发布更新
          </button>
        </div>
      </footer>
    </form>
  );
}
