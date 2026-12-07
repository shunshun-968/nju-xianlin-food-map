import { useEffect, useRef, useState } from 'react';
import { adminCommentImageUrl, request, type Content, type Page } from '../../services/community';
import { UiIcon } from '../UiIcon';
import { openImageLightbox } from './ImageLightbox';
import { ModerationActions } from './ModerationActions';
import { UserAvatar } from './UserAvatar';
import { hasWindowDraft, WindowEditor } from './WindowEditor';
import { getStallPhotoKeys } from '../../data/window-photos';

const api = '/api/community/admin';
type StallOption = {
  id: string;
  name: string;
  number: string | null;
  active: boolean;
  venueId: string;
  venueName: string;
  floorId: string;
  floorName: string;
  hasPhotos: boolean;
  source: 'verified' | 'unverified' | 'sample' | null;
};
const metrics = [
  ['totalUsers', '注册用户'],
  ['publicComments', '公开评论'],
  ['userImages', '用户上传图片'],
  ['stallLikes', '窗口点赞'],
  ['stallFavorites', '窗口收藏'],
  ['todayUsers', '今日新增用户'],
  ['todayComments', '今日新增评论'],
  ['todayImages', '今日新增图片'],
] as const;
type Rank = { id: string; name: string; count: number };
type Overview = Record<(typeof metrics)[number][0], number> & {
  byComments: Rank[];
  byLikes: Rank[];
  coverage: { total: number; photographed: number; verified: number };
  trend: { day: string; users: number; comments: number }[];
};
const statuses = { approved: '公开', rejected: '已下架', pending: '待审核' };
type ModerationItem = Content & {
  stallId: string;
  stallName: string;
  stallAvailable: boolean;
  status: keyof typeof statuses;
};
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Shanghai',
});

function ActivityTrend({ rows }: { rows: Overview['trend'] }) {
  const peak = Math.max(1, ...rows.flatMap(({ users, comments }) => [users, comments]));
  return (
    <section className="xhs-admin-card xhs-trend" aria-label="近 7 天活跃">
      <h3>近 7 天活跃</h3>
      <p className="xhs-trend-legend">
        <span>新增评论</span>
        <span>新增用户</span>
      </p>
      <ol>
        {rows.map(({ day, comments, users }) => (
          <li
            key={day}
            title={`${day} · ${comments} 条评论 · ${users} 名用户`}
            aria-label={`${day}，新增评论 ${comments} 条，新增用户 ${users} 名`}
          >
            <div className="xhs-trend-bars" aria-hidden="true">
              <span style={{ height: `${(comments / peak) * 100}%` }}>
                {comments > 0 && <small>{comments}</small>}
              </span>
              <span style={{ height: `${(users / peak) * 100}%` }}>
                {users > 0 && <small>{users}</small>}
              </span>
            </div>
            <time dateTime={day}>{day.slice(5).replace('-', '/')}</time>
          </li>
        ))}
      </ol>
    </section>
  );
}

function AdminOverview({ onIncomplete }: { onIncomplete: () => void }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    request<Overview>(`${api}/overview`, { signal: controller.signal })
      .then((next) => {
        if (!controller.signal.aborted) setOverview(next);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [refresh]);

  return (
    <section aria-label="运营数据概览">
      <div className="xhs-admin-toolbar">
        <span>今日按北京时间统计</span>
        <button type="button" disabled={loading} onClick={() => setRefresh((n) => n + 1)}>
          <UiIcon name="reset" size={16} /> {loading ? '刷新中…' : '刷新数据'}
        </button>
      </div>
      {error && (
        <p className="community-error" role="alert">
          {error}
        </p>
      )}
      {overview && (
        <>
          <dl className="xhs-admin-metrics">
            {metrics.map(([key, label]) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd>{overview[key].toLocaleString('zh-CN')}</dd>
              </div>
            ))}
          </dl>
          <div className="xhs-admin-insights">
            <button type="button" className="xhs-admin-card xhs-coverage" onClick={onIncomplete}>
              <strong>资料完善进度</strong>
              <span className="xhs-coverage-counts">
                <span>
                  <b>{overview.coverage.photographed}</b> 有实拍图窗口
                </span>
                <span>
                  <b>{overview.coverage.verified}</b> 已核实窗口
                </span>
              </span>
              <small>
                共 {overview.coverage.total} 个窗口 · 查看缺图或待核实{' '}
                <UiIcon name="chevron-right" size={15} />
              </small>
            </button>
            <ActivityTrend rows={overview.trend} />
          </div>
          <div className="xhs-admin-rankings">
            {(
              [
                ['评论排行', overview.byComments],
                ['点赞排行', overview.byLikes],
              ] as const
            ).map(([label, rows]) => (
              <section key={label} className="xhs-admin-card">
                <h3>{label}</h3>
                {rows.length ? (
                  <ol>
                    {rows.map((row) => (
                      <li key={row.id}>
                        <span>{row.name}</span>
                        <strong>{row.count.toLocaleString('zh-CN')}</strong>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p>暂无记录</p>
                )}
              </section>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function AdminComments({
  stalls,
  writes,
  onBusy,
  onChanged,
  onOpenStall,
}: {
  stalls: StallOption[];
  writes: boolean;
  onBusy: (busy: boolean) => void;
  onChanged: () => void;
  onOpenStall: (id: string, commentId?: string) => void;
}) {
  const [windowFilter, setWindowFilter] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [photoOnly, setPhotoOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [cursor, setCursor] = useState<string | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [rows, setRows] = useState<ModerationItem[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams(search);
    if (cursor) params.set('before', cursor);
    if (photoOnly) params.set('hasPhotos', '1');
    setLoading(true);
    setError('');
    request<Page<ModerationItem>>(`${api}/comments?${params}`, { signal: controller.signal })
      .then(({ items, next: more }) => {
        if (controller.signal.aborted) return;
        setRows((current) => (cursor ? [...current, ...items] : items));
        setNext(more);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [search, cursor, refresh, photoOnly]);

  function searchComments() {
    const params = new URLSearchParams();
    if (windowFilter) params.set('stallId', windowFilter);
    if (query.trim()) params.set('q', query.trim());
    if (status) params.set('status', status);
    setSearch(params.toString());
    setNotice('');
    setCursor(null);
    setRefresh((n) => n + 1);
  }

  function moderated(message: string) {
    setNotice(message);
    setCursor(null);
    setRefresh((n) => n + 1);
    onChanged();
  }

  return (
    <section aria-label="评论管理">
      <form
        className="xhs-admin-filters"
        onSubmit={(event) => {
          event.preventDefault();
          searchComments();
        }}
      >
        <select
          aria-label="筛选评论窗口"
          value={windowFilter}
          onChange={(e) => setWindowFilter(e.target.value)}
        >
          <option value="">全部窗口</option>
          {stalls.map((stall) => (
            <option key={stall.id} value={stall.id}>
              {stall.venueName} · {stall.floorName} · {stall.name}
            </option>
          ))}
        </select>
        <input
          type="search"
          aria-label="评论关键词"
          placeholder="搜索评论正文"
          maxLength={200}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          aria-label="筛选评论状态"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">全部状态</option>
          {Object.entries(statuses).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <button type="submit" disabled={busy || loading}>
          <UiIcon name="search" size={16} /> 检索
        </button>
        <button
          type="button"
          className="xhs-filter-pill"
          disabled={busy}
          aria-pressed={photoOnly}
          onClick={() => {
            setPhotoOnly(!photoOnly);
            setCursor(null);
          }}
        >
          <UiIcon name="image" size={16} /> 仅看带图
        </button>
      </form>
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p className="community-error" role="alert">
          {error}
        </p>
      )}
      {loading && <p role="status">加载评论中…</p>}
      {!rows.length && !loading && !error && <p>没有符合条件的评论。</p>}
      <div className="xhs-admin-comments" aria-busy={loading || busy}>
        {rows.map((item) => {
          const images = (item.images ?? []).map(({ id }) => ({
            src: adminCommentImageUrl(id),
            alt: '评论配图',
          }));
          return (
            <article className="xhs-admin-card" key={item.id}>
              <header>
                <UserAvatar size={34} avatarId={item.avatarId} avatarColor={item.avatarColor} />
                <div>
                  <strong>{item.nickname || '食光用户'}</strong>
                  <small>
                    {item.stallName} ·{' '}
                    {item.createdAt && dateFormat.format(new Date(item.createdAt))}
                  </small>
                </div>
                <span className="xhs-admin-status" data-status={item.status}>
                  {statuses[item.status]}
                </span>
              </header>
              <p className="xhs-admin-comment-body">{item.body}</p>
              {images.length > 0 && (
                <div className="xhs-admin-comment-photos">
                  {images.map((image, index) => (
                    <button
                      type="button"
                      key={image.src}
                      aria-label={`查看配图 ${index + 1}`}
                      onClick={(event) => openImageLightbox(images, index, event.currentTarget)}
                    >
                      <img loading="lazy" src={image.src} alt={image.alt} />
                    </button>
                  ))}
                </div>
              )}
              <footer>
                <span>
                  <UiIcon name="heart" size={16} /> {item.likes ?? 0}
                </span>
                <button
                  type="button"
                  disabled={busy || !item.stallAvailable}
                  onClick={() =>
                    onOpenStall(item.stallId, item.status === 'approved' ? item.id : undefined)
                  }
                >
                  原窗口 <UiIcon name="arrow-up-right" size={15} />
                </button>
              </footer>
              {writes && (
                <ModerationActions
                  id={item.id}
                  status={item.status}
                  disabled={busy || loading}
                  onBusy={(active) => {
                    setBusy(active);
                    onBusy(active);
                  }}
                  onChanged={moderated}
                />
              )}
            </article>
          );
        })}
      </div>
      {next && (
        <button
          className="xhs-admin-more"
          type="button"
          disabled={loading || busy}
          onClick={() => (cursor === next ? setRefresh((n) => n + 1) : setCursor(next))}
        >
          加载更多
        </button>
      )}
    </section>
  );
}

const tabs = { overview: '运营概览', windows: '窗口编辑', comments: '评论管理' };
const coverageLabels = {
  all: '全部资料状态',
  incomplete: '缺图或待核实',
  missing: '仅看缺图',
  unverified: '仅看待核实',
};
type CoverageFilter = keyof typeof coverageLabels;
type AuditItem = {
  id: number;
  action: 'publish_window' | 'moderate_comment' | 'delete_comment';
  createdAt: string;
  actor: string | null;
  stallName: string | null;
  status: string | null;
  reason: string | null;
};
const relative = new Intl.RelativeTimeFormat('zh-CN', { numeric: 'auto' });

function RecentOperations({ onClose }: { onClose: () => void }) {
  const [items, setItems] = useState<AuditItem[] | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    request<{ items: AuditItem[] }>(`${api}/audit`, { signal: controller.signal })
      .then(({ items }) => {
        if (!controller.signal.aborted) setItems(items);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause.message);
      });
    return () => controller.abort();
  }, [retry]);
  return (
    <aside className="xhs-audit-drawer" aria-labelledby="recent-operations-title">
      <header>
        <h3 id="recent-operations-title">最近操作</h3>
        <button type="button" aria-label="关闭操作记录" onClick={onClose}>
          <UiIcon name="close" size={17} />
        </button>
      </header>
      {error ? (
        <p role="alert">
          {error}{' '}
          <button type="button" onClick={() => setRetry((n) => n + 1)}>
            重试
          </button>
        </p>
      ) : !items ? (
        <p role="status">加载操作记录…</p>
      ) : !items.length ? (
        <p>暂无操作记录。</p>
      ) : (
        <ol>
          {items.map((item) => {
            const minutes = Math.max(
              0,
              Math.floor((Date.now() - Date.parse(item.createdAt)) / 60_000),
            );
            const ago =
              minutes < 1
                ? '刚刚'
                : minutes < 60
                  ? relative.format(-minutes, 'minute')
                  : minutes < 1440
                    ? relative.format(-Math.floor(minutes / 60), 'hour')
                    : relative.format(-Math.floor(minutes / 1440), 'day');
            const action =
              item.action === 'publish_window'
                ? '更新了窗口资料'
                : item.action === 'delete_comment'
                  ? '删除了评论'
                  : item.status === 'approved'
                    ? '恢复了评论'
                    : '下架了评论';
            return (
              <li key={item.id}>
                <span>
                  <strong>{item.actor || '管理员'}</strong> {action}
                </span>
                <time dateTime={item.createdAt} title={dateFormat.format(new Date(item.createdAt))}>
                  {ago}
                </time>
                {(item.stallName || item.reason) && (
                  <small>{[item.stallName, item.reason].filter(Boolean).join(' · ')}</small>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </aside>
  );
}

export function AdminPanel({
  initialStallId,
  draftScope,
  writes,
  onClose,
  onPublished,
  onContentChange,
  onOpenStall,
}: {
  initialStallId: string | null;
  draftScope: string;
  writes: boolean;
  onClose: () => void;
  onPublished: () => void;
  onContentChange: () => void;
  onOpenStall: (id: string, commentId?: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<keyof typeof tabs>(initialStallId ? 'windows' : 'overview');
  const [stalls, setStalls] = useState<StallOption[]>([]);
  const [stallsError, setStallsError] = useState('');
  const [stallsLoading, setStallsLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [id, setId] = useState<string | null>(initialStallId);
  const [venue, setVenue] = useState('');
  const [floor, setFloor] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [coverage, setCoverage] = useState<CoverageFilter>('all');
  const [auditOpen, setAuditOpen] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function leaveEditor(action: () => void) {
    if (busy || (dirty && !window.confirm('草稿还有未保存的改动，确定离开吗？'))) return;
    setDirty(false);
    action();
  }

  function chooseStall(next: string | null) {
    if (next !== id) leaveEditor(() => setId(next));
  }

  useEffect(() => {
    if (tab === 'overview') return;
    const controller = new AbortController();
    setStallsLoading(true);
    setStallsError('');
    request<{ items: StallOption[] }>(`${api}/stalls`, { signal: controller.signal })
      .then(({ items }) => {
        if (!controller.signal.aborted) setStalls(items);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setStallsError(cause.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setStallsLoading(false);
      });
    return () => controller.abort();
  }, [tab, retry]);

  const selected = stalls.find((stall) => stall.id === id);
  const venues = new Map(stalls.map((stall) => [stall.venueId, stall.venueName]));
  const floors = new Map(
    stalls
      .filter((stall) => !venue || stall.venueId === venue)
      .map((stall) => [
        stall.floorId,
        venue ? stall.floorName : `${stall.venueName} · ${stall.floorName}`,
      ]),
  );
  const search = query.trim().toLowerCase();
  const options = stalls.filter(
    (stall) =>
      (!venue || stall.venueId === venue) &&
      (!floor || stall.floorId === floor) &&
      (coverage === 'all' ||
        ((coverage === 'missing' || coverage === 'incomplete') && !stall.hasPhotos) ||
        ((coverage === 'unverified' || coverage === 'incomplete') &&
          stall.source !== 'verified')) &&
      (!search ||
        [stall.name, stall.number, stall.id].some((value) =>
          value?.toLowerCase().includes(search),
        )),
  );

  return (
    <dialog
      className="foodmap-dialog xhs-admin-dialog"
      ref={dialog}
      aria-labelledby="admin-title"
      onCancel={(event) => {
        event.preventDefault();
        if (auditOpen) setAuditOpen(false);
        else leaveEditor(onClose);
      }}
    >
      <header className="xhs-admin-heading">
        <h2 id="admin-title">管理后台</h2>
        <div className="xhs-admin-header-actions">
          <button type="button" aria-expanded={auditOpen} onClick={() => setAuditOpen(!auditOpen)}>
            操作记录
          </button>
          <button
            className="xhs-close-btn"
            type="button"
            disabled={busy}
            onClick={() => leaveEditor(onClose)}
            aria-label="关闭管理后台"
          >
            <UiIcon name="close" size={20} />
          </button>
        </div>
      </header>
      {auditOpen && <RecentOperations onClose={() => setAuditOpen(false)} />}
      <nav className="xhs-profile-tabs xhs-admin-tabs" aria-label="管理后台分区">
        {Object.entries(tabs).map(([key, label]) => (
          <button
            type="button"
            key={key}
            disabled={busy}
            aria-pressed={tab === key}
            onClick={() => key !== tab && leaveEditor(() => setTab(key as keyof typeof tabs))}
          >
            {label}
          </button>
        ))}
      </nav>
      <div className="xhs-admin-scroll">
        {tab !== 'overview' && stallsError && (
          <p className="community-error" role="alert">
            {stallsError}{' '}
            <button type="button" onClick={() => setRetry((n) => n + 1)}>
              重试窗口列表
            </button>
          </p>
        )}
        {tab === 'overview' ? (
          <AdminOverview
            onIncomplete={() => {
              setId(null);
              setVenue('');
              setFloor('');
              setQuery('');
              setCoverage('incomplete');
              setTab('windows');
            }}
          />
        ) : tab === 'comments' ? (
          <AdminComments
            stalls={stalls}
            writes={writes}
            onBusy={setBusy}
            onChanged={onContentChange}
            onOpenStall={(stall, comment) => {
              onClose();
              onOpenStall(stall, comment);
            }}
          />
        ) : (
          <section className="xhs-admin-windows" aria-label="窗口编辑">
            <div className="xhs-admin-filters">
              {id && (
                <button type="button" disabled={busy} onClick={() => chooseStall(null)}>
                  <UiIcon name="arrow-left" size={17} /> 返回
                </button>
              )}
              <select
                value={venue}
                aria-label="选择食堂"
                disabled={busy}
                onChange={(e) => {
                  setVenue(e.target.value);
                  setFloor('');
                }}
              >
                <option value="">全部食堂</option>
                {[...venues].map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                value={coverage}
                aria-label="筛选资料完善状态"
                disabled={busy}
                onChange={(e) => setCoverage(e.target.value as CoverageFilter)}
              >
                {Object.entries(coverageLabels).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                value={floor}
                aria-label="选择楼层"
                disabled={busy}
                onChange={(e) => setFloor(e.target.value)}
              >
                <option value="">全部楼层</option>
                {[...floors].map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <input
                type="search"
                aria-label="搜索窗口"
                placeholder="搜索名称或编号"
                value={query}
                disabled={busy}
                onChange={(e) => setQuery(e.target.value)}
              />
              <select
                value={id ?? ''}
                aria-label="切换窗口"
                disabled={busy || stallsLoading}
                onChange={(e) => chooseStall(e.target.value || null)}
              >
                <option value="">{stallsLoading ? '加载窗口中…' : '选择窗口'}</option>
                {selected && !options.includes(selected) && (
                  <option value={selected.id}>
                    {selected.name}（当前窗口）
                    {hasWindowDraft(draftScope, selected.id) ? ' · 草稿' : ''}
                  </option>
                )}
                {options.map((stall) => (
                  <option key={stall.id} value={stall.id}>
                    {stall.number ? `${stall.number} · ` : ''}
                    {stall.name}
                    {stall.active ? '' : '（下线）'}
                    {hasWindowDraft(draftScope, stall.id) ? ' · 草稿' : ''}
                  </option>
                ))}
              </select>
            </div>
            {id ? (
              <WindowEditor
                key={id}
                id={id}
                location={selected ? `${selected.venueName} · ${selected.floorName}` : '加载位置…'}
                draftScope={draftScope}
                writes={writes}
                onBusy={setBusy}
                onDraftState={setDirty}
                onPublished={(profile) => {
                  setStalls((rows) =>
                    rows.map((row) =>
                      row.id === profile.id
                        ? {
                            ...row,
                            name: profile.name ?? '待补充',
                            number: profile.number,
                            active: profile.active,
                            source: profile.source,
                            hasPhotos: !!getStallPhotoKeys(
                              profile.id,
                              profile.photoKey,
                              profile.photoKeys,
                            ).length,
                          }
                        : row,
                    ),
                  );
                  onPublished();
                }}
              />
            ) : (
              !stallsLoading &&
              !stallsError &&
              (options.length ? (
                <ul className="xhs-admin-window-list">
                  {options.map((stall) => (
                    <li key={stall.id}>
                      <button type="button" onClick={() => chooseStall(stall.id)}>
                        <span>
                          <strong>
                            {stall.name}
                            {stall.number ? ` · ${stall.number}` : ''}
                            {hasWindowDraft(draftScope, stall.id) && (
                              <span className="xhs-window-draft-badge">草稿</span>
                            )}
                          </strong>
                          <small>
                            {stall.venueName} · {stall.floorName}
                            {stall.active ? '' : ' · 已下线'}
                          </small>
                        </span>
                        <UiIcon name="chevron-right" size={17} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>没有符合条件的窗口。</p>
              ))
            )}
          </section>
        )}
      </div>
    </dialog>
  );
}
