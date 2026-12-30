import { useEffect, useRef, useState } from 'react';
import { adminCommentImageUrl, request, type Content, type Page } from '../../services/community';
import { UiIcon } from '../UiIcon';
import { AdminFeedback } from './AdminFeedback';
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
  ['publicComments', '公开评论'],
  ['userImages', '用户上传图片'],
  ['stallLikes', '窗口点赞'],
  ['stallFavorites', '窗口收藏'],
  ['todayUsers', '今日新增用户'],
  ['todayComments', '今日新增评论'],
  ['todayImages', '今日新增图片'],
] as const;
type Rank = { id: string; name: string; count: number };
type Presence = { onlineUsers: number; onlineSignedIn: number };
type Overview = Record<(typeof metrics)[number][0], number> & {
  totalUsers: number;
  onlineUsers: number;
  onlineSignedIn: number;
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
  authorAccount?: string | null;
};
type RegisteredUser = {
  id: number;
  registrationNumber: number;
  username: string | null;
  provider: string | null;
  nickname: string;
  role: 'member' | 'moderator' | 'admin';
  avatarId: string | null;
  avatarColor: number | null;
  createdAt: string;
  comments: number;
  favorites: number;
  receivedLikes: number;
  lastActiveAt: string | null;
};
const activityLabels = {
  register: '注册',
  login: '登录',
  logout: '退出登录',
  comment: '发表评论',
  reply: '发表回复',
  edit_comment: '编辑评论',
  delete_comment: '删除评论',
  like_comment: '点赞评论',
  unlike_comment: '取消点赞评论',
  like_stall: '点赞窗口',
  unlike_stall: '取消点赞窗口',
  favorite_stall: '收藏窗口',
  unfavorite_stall: '取消收藏窗口',
  update_nickname: '修改昵称',
  update_avatar: '更换头像',
  reset_avatar: '恢复默认头像',
} as const;
type ActivityAction = keyof typeof activityLabels;
type ActivityItem = {
  id: number;
  createdAt: string;
  username: string | null;
  provider: string | null;
  nickname: string;
  avatarId: string | null;
  avatarColor: number | null;
  role: 'member' | 'moderator' | 'admin';
  action: ActivityAction;
  stallId: string | null;
  stallName: string | null;
  stallAvailable: boolean;
  targetId: string | null;
  detail: { excerpt?: string; photos?: number; nickname?: string; provider?: string } | null;
};
const roleLabels: Record<RegisteredUser['role'], string> = {
  admin: '管理员',
  moderator: '协管员',
  member: '普通用户',
};
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Shanghai',
});
const exactDateFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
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

function AdminOverview({
  presence,
  onPresence,
  onOpenUsers,
  onIncomplete,
}: {
  presence: Presence | null;
  onPresence: (next: Presence) => void;
  onOpenUsers: () => void;
  onIncomplete: () => void;
}) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const onPresenceRef = useRef(onPresence);
  onPresenceRef.current = onPresence;
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    request<Overview>(`${api}/overview`, { signal: controller.signal })
      .then((next) => {
        if (controller.signal.aborted) return;
        setOverview(next);
        onPresenceRef.current({
          onlineUsers: next.onlineUsers ?? 0,
          onlineSignedIn: next.onlineSignedIn ?? 0,
        });
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [refresh]);

  const onlineUsers = presence?.onlineUsers ?? overview?.onlineUsers ?? 0;
  const onlineSignedIn = presence?.onlineSignedIn ?? overview?.onlineSignedIn ?? 0;

  return (
    <section aria-label="运营数据概览">
      <div className="xhs-admin-toolbar">
        <span>今日按北京时间统计 · 当前网站人数每 15 秒刷新</span>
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
            <div className="xhs-metric-live">
              <dt>
                <span className="xhs-online-dot" aria-hidden="true" />
                当前网站人数
              </dt>
              <dd>{onlineUsers.toLocaleString('zh-CN')}</dd>
              <small>含 {onlineSignedIn.toLocaleString('zh-CN')} 名已登录</small>
            </div>
            <div className="xhs-metric-clickable">
              <button
                type="button"
                className="xhs-metric-trigger"
                onClick={onOpenUsers}
                aria-label={`注册用户 ${overview.totalUsers} 人，点击查看注册用户明细`}
              >
                <dt>注册用户</dt>
                <dd>{overview.totalUsers.toLocaleString('zh-CN')}</dd>
                <small>
                  查看明细 <UiIcon name="chevron-right" size={14} />
                </small>
              </button>
            </div>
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

function AdminUsers({
  onBack,
  onInspectActivity,
}: {
  onBack: () => void;
  onInspectActivity: (username: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [cursor, setCursor] = useState<string | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [rows, setRows] = useState<RegisteredUser[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (search) params.set('q', search);
    if (cursor) params.set('before', cursor);
    setLoading(true);
    setError('');
    request<Page<RegisteredUser>>(`${api}/users?${params}`, { signal: controller.signal })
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
  }, [search, cursor, refresh]);

  return (
    <section aria-label="注册用户明细">
      <div className="xhs-admin-toolbar xhs-subview-bar">
        <div className="xhs-subview-title">
          <button type="button" onClick={onBack}>
            <UiIcon name="arrow-left" size={16} /> 返回运营概览
          </button>
          <h3>注册用户明细</h3>
        </div>
        <button type="button" disabled={loading} onClick={() => { setCursor(null); setRefresh((n) => n + 1); }}>
          <UiIcon name="reset" size={16} /> 刷新
        </button>
      </div>
      <form
        className="xhs-admin-filters"
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(query.trim());
          setCursor(null);
          setRefresh((n) => n + 1);
        }}
      >
        <input
          type="search"
          aria-label="搜索注册用户"
          placeholder="搜索学号 / 用户名、昵称或编号"
          maxLength={200}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="submit" disabled={loading}>
          <UiIcon name="search" size={16} /> 检索
        </button>
        {search && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setSearch('');
              setCursor(null);
            }}
          >
            清空
          </button>
        )}
      </form>
      {error && (
        <p className="community-error" role="alert">
          {error}
        </p>
      )}
      {loading && !rows.length && <p role="status">加载注册用户中…</p>}
      {!loading && !error && !rows.length && <p>没有符合条件的注册用户。</p>}
      {rows.length > 0 && (
        <div className="xhs-admin-table-wrap">
          <table className="xhs-admin-table">
            <thead>
              <tr>
                <th>编号</th>
                <th>用户昵称</th>
                <th>用户名 / 学号</th>
                <th>注册时间</th>
                <th>互动统计</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((user) => (
                <tr key={user.registrationNumber}>
                  <td data-label="编号" className="xhs-table-mono">
                    #{user.registrationNumber}
                  </td>
                  <td data-label="用户昵称">
                    <div className="xhs-table-user">
                      <UserAvatar size={28} avatarId={user.avatarId} avatarColor={user.avatarColor} />
                      <span>
                        <strong>{user.nickname}</strong>
                        <span className="xhs-role-badge" data-role={user.role}>
                          {roleLabels[user.role]}
                        </span>
                      </span>
                    </div>
                  </td>
                  <td data-label="用户名 / 学号">
                    <div className="xhs-table-account">
                      <bdi className="xhs-table-mono">{user.username || '—'}</bdi>
                      {user.provider && (
                        <small>{user.provider === 'nju-cas' ? '南大统一认证' : '本地测试'}</small>
                      )}
                    </div>
                  </td>
                  <td data-label="注册时间" className="xhs-table-time">
                    <time dateTime={user.createdAt}>{exactDateFormat.format(new Date(user.createdAt))}</time>
                    {user.lastActiveAt && (
                      <small>
                        最近活跃 {dateFormat.format(new Date(user.lastActiveAt))}
                      </small>
                    )}
                  </td>
                  <td data-label="互动统计" className="xhs-table-stats">
                    <span>评论 {user.comments}</span>
                    <span>收藏 {user.favorites}</span>
                    <span>获赞 {user.receivedLikes}</span>
                  </td>
                  <td data-label="操作">
                    {user.username ? (
                      <button
                        type="button"
                        onClick={() => onInspectActivity(user.username!)}
                      >
                        行为明细
                      </button>
                    ) : (
                      <span>—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {next && (
        <button
          className="xhs-admin-more"
          type="button"
          disabled={loading}
          onClick={() => (cursor === next ? setRefresh((n) => n + 1) : setCursor(next))}
        >
          {loading ? '加载中…' : '加载更多'}
        </button>
      )}
    </section>
  );
}

function AdminActivities({
  accountFilter,
  onClearAccount,
  onOpenComment,
  onOpenStall,
}: {
  accountFilter: string | null;
  onClearAccount: () => void;
  onOpenComment: (stallId: string | null, commentId: string) => void;
  onOpenStall: (stallId: string) => void;
}) {
  const [action, setAction] = useState('');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [cursor, setCursor] = useState<string | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [rows, setRows] = useState<ActivityItem[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setCursor(null);
  }, [accountFilter]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (action) params.set('action', action);
    if (search) params.set('q', search);
    if (accountFilter) params.set('account', accountFilter);
    if (cursor) params.set('before', cursor);
    setLoading(true);
    setError('');
    request<Page<ActivityItem>>(`${api}/activities?${params}`, { signal: controller.signal })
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
  }, [action, search, accountFilter, cursor, refresh]);

  function describeDetail(item: ActivityItem): string {
    const parts: string[] = [];
    if (item.stallName) parts.push(item.stallName);
    if (item.detail?.excerpt) parts.push(`「${item.detail.excerpt}」`);
    if (item.detail?.photos && item.detail.photos > 0) parts.push(`附 ${item.detail.photos} 图`);
    if (item.action === 'update_nickname' && item.detail?.nickname) {
      parts.push(`改为「${item.detail.nickname}」`);
    }
    if ((item.action === 'register' || item.action === 'login' || item.action === 'logout') && item.detail?.provider) {
      parts.push(item.detail.provider === 'nju-cas' ? '南大统一认证' : '本地测试账号');
    }
    return parts.join(' · ') || '—';
  }

  return (
    <section aria-label="用户行为明细">
      <form
        className="xhs-admin-filters"
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(query.trim());
          setCursor(null);
          setRefresh((n) => n + 1);
        }}
      >
        <select
          aria-label="筛选行为类型"
          value={action}
          onChange={(e) => {
            setAction(e.target.value);
            setCursor(null);
          }}
        >
          <option value="">全部行为</option>
          {Object.entries(activityLabels).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <input
          type="search"
          aria-label="搜索用户行为"
          placeholder="搜索用户名 / 学号、昵称、窗口或内容"
          maxLength={200}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="submit" disabled={loading}>
          <UiIcon name="search" size={16} /> 检索
        </button>
        <button
          type="button"
          disabled={loading}
          onClick={() => {
            setCursor(null);
            setRefresh((n) => n + 1);
          }}
        >
          <UiIcon name="reset" size={16} /> 刷新
        </button>
      </form>
      {accountFilter && (
        <div className="xhs-focus-banner">
          <span>
            正在查看用户 <strong className="xhs-table-mono">{accountFilter}</strong> 的操作明细
          </span>
          <button type="button" onClick={onClearAccount}>
            查看全部用户
          </button>
        </div>
      )}
      {error && (
        <p className="community-error" role="alert">
          {error}
        </p>
      )}
      {loading && !rows.length && <p role="status">加载用户行为明细中…</p>}
      {!loading && !error && !rows.length && <p>没有符合条件的行为记录。</p>}
      {rows.length > 0 && (
        <div className="xhs-admin-table-wrap">
          <table className="xhs-admin-table">
            <thead>
              <tr>
                <th>时间</th>
                <th>用户名 / 学号</th>
                <th>昵称</th>
                <th>行为</th>
                <th>详情</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => {
                const canInspectComment =
                  ['comment', 'reply', 'edit_comment', 'like_comment'].includes(item.action) &&
                  !!item.targetId;
                return (
                  <tr key={item.id}>
                    <td data-label="时间" className="xhs-table-time">
                      <time dateTime={item.createdAt}>
                        {exactDateFormat.format(new Date(item.createdAt))}
                      </time>
                    </td>
                    <td data-label="用户名 / 学号" className="xhs-table-mono">
                      <bdi>{item.username || '—'}</bdi>
                    </td>
                    <td data-label="昵称">
                      <div className="xhs-table-user">
                        <UserAvatar size={26} avatarId={item.avatarId} avatarColor={item.avatarColor} />
                        <strong>{item.nickname || '食光用户'}</strong>
                      </div>
                    </td>
                    <td data-label="行为">
                      <span className="xhs-action-pill" data-action={item.action}>
                        {activityLabels[item.action] ?? item.action}
                      </span>
                    </td>
                    <td data-label="详情" className="xhs-table-detail">
                      <span>{describeDetail(item)}</span>
                      {canInspectComment && (
                        <button
                          type="button"
                          className="xhs-table-link"
                          onClick={() => onOpenComment(item.stallId, item.targetId!)}
                        >
                          查看评论
                        </button>
                      )}
                      {!canInspectComment && item.stallId && item.stallAvailable && (
                        <button
                          type="button"
                          className="xhs-table-link"
                          onClick={() => onOpenStall(item.stallId!)}
                        >
                          查看窗口
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {next && (
        <button
          className="xhs-admin-more"
          type="button"
          disabled={loading}
          onClick={() => (cursor === next ? setRefresh((n) => n + 1) : setCursor(next))}
        >
          {loading ? '加载中…' : '加载更多'}
        </button>
      )}
    </section>
  );
}

function AdminComments({
  stalls,
  writes,
  focusCommentId,
  onClearFocus,
  onBusy,
  onChanged,
  onOpenStall,
}: {
  stalls: StallOption[];
  writes: boolean;
  focusCommentId: string | null;
  onClearFocus: () => void;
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
    setLoading(true);
    setError('');
    if (focusCommentId) {
      request<ModerationItem>(`${api}/comments/${encodeURIComponent(focusCommentId)}`, {
        signal: controller.signal,
      })
        .then((item) => {
          if (controller.signal.aborted) return;
          setRows([item]);
          setNext(null);
        })
        .catch((cause) => {
          if (!controller.signal.aborted) {
            setRows([]);
            setError(cause.message);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
      return () => controller.abort();
    }
    const params = new URLSearchParams(search);
    if (cursor) params.set('before', cursor);
    if (photoOnly) params.set('hasPhotos', '1');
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
  }, [focusCommentId, search, cursor, refresh, photoOnly]);

  function searchComments() {
    if (focusCommentId) onClearFocus();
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
    if (focusCommentId && message.includes('删除')) {
      onClearFocus();
    }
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
          placeholder="搜索评论正文、昵称或学号"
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
      {focusCommentId && (
        <div className="xhs-focus-banner">
          <span>已定位到目标评论，可直接执行下架或永久删除。</span>
          <button type="button" onClick={onClearFocus}>
            查看全部评论
          </button>
        </div>
      )}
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
            <article
              className={`xhs-admin-card${focusCommentId === item.id ? ' is-focused' : ''}`}
              key={item.id}
            >
              <header>
                <UserAvatar size={34} avatarId={item.avatarId} avatarColor={item.avatarColor} />
                <div>
                  <div className="xhs-admin-comment-author">
                    <strong>{item.nickname || '食光用户'}</strong>
                    {item.authorAccount && (
                      <span className="xhs-student-id">学号 {item.authorAccount}</span>
                    )}
                  </div>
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

const tabs = {
  overview: '运营概览',
  windows: '窗口编辑',
  comments: '评论管理',
  feedback: '反馈管理',
  activity: '用户行为',
} as const;
export type AdminTab = keyof typeof tabs;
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
  initialTab,
  initialStallId,
  initialCommentId = null,
  draftScope,
  writes,
  onClose,
  onPublished,
  onContentChange,
  onOpenStall,
}: {
  initialTab?: AdminTab;
  initialStallId: string | null;
  initialCommentId?: string | null;
  draftScope: string;
  writes: boolean;
  onClose: () => void;
  onPublished: () => void;
  onContentChange: () => void;
  onOpenStall: (id: string, commentId?: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<AdminTab>(
    initialTab ?? (initialCommentId ? 'comments' : initialStallId ? 'windows' : 'overview'),
  );
  const [showUsers, setShowUsers] = useState(false);
  const [activityAccount, setActivityAccount] = useState<string | null>(null);
  const [focusCommentId, setFocusCommentId] = useState<string | null>(initialCommentId);
  const [presence, setPresence] = useState<Presence | null>(null);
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
    let active = true;
    let currentController: AbortController | null = null;
    const pollPresence = () => {
      currentController?.abort();
      const controller = new AbortController();
      currentController = controller;
      request<Presence>(`${api}/presence`, { signal: controller.signal })
        .then((next) => {
          if (active && !controller.signal.aborted) setPresence(next);
        })
        .catch(() => {});
    };
    pollPresence();
    const timer = window.setInterval(pollPresence, 15_000);
    return () => {
      active = false;
      currentController?.abort();
      window.clearInterval(timer);
    };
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
    if (tab !== 'windows' && tab !== 'comments') return;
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
        <div className="xhs-admin-title-group">
          <h2 id="admin-title">管理后台</h2>
          {presence && (
            <span className="xhs-online-pill" title="当前在线访问人数（近 75 秒内活跃）">
              <span className="xhs-online-dot" aria-hidden="true" />
              当前在线 {presence.onlineUsers.toLocaleString('zh-CN')} 人
            </span>
          )}
        </div>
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
            onClick={() =>
              leaveEditor(() => {
                setTab(key as AdminTab);
                if (key === 'overview') setShowUsers(false);
                if (key !== 'comments') setFocusCommentId(null);
              })
            }
          >
            {label}
          </button>
        ))}
      </nav>
      <div className="xhs-admin-scroll">
        {(tab === 'windows' || tab === 'comments') && stallsError && (
          <p className="community-error" role="alert">
            {stallsError}{' '}
            <button type="button" onClick={() => setRetry((n) => n + 1)}>
              重试窗口列表
            </button>
          </p>
        )}
        {tab === 'overview' ? (
          showUsers ? (
            <AdminUsers
              onBack={() => setShowUsers(false)}
              onInspectActivity={(username) => {
                setShowUsers(false);
                setActivityAccount(username);
                setTab('activity');
              }}
            />
          ) : (
            <AdminOverview
              presence={presence}
              onPresence={setPresence}
              onOpenUsers={() => setShowUsers(true)}
              onIncomplete={() => {
                setId(null);
                setVenue('');
                setFloor('');
                setQuery('');
                setCoverage('incomplete');
                setTab('windows');
              }}
            />
          )
        ) : tab === 'activity' ? (
          <AdminActivities
            accountFilter={activityAccount}
            onClearAccount={() => setActivityAccount(null)}
            onOpenComment={(_stallId, commentId) => {
              setFocusCommentId(commentId);
              setTab('comments');
            }}
            onOpenStall={(stall) => {
              onClose();
              onOpenStall(stall);
            }}
          />
        ) : tab === 'comments' ? (
          <AdminComments
            stalls={stalls}
            writes={writes}
            focusCommentId={focusCommentId}
            onClearFocus={() => setFocusCommentId(null)}
            onBusy={setBusy}
            onChanged={onContentChange}
            onOpenStall={(stall, comment) => {
              onClose();
              onOpenStall(stall, comment);
            }}
          />
        ) : tab === 'feedback' ? (
          <AdminFeedback writes={writes} onBusy={setBusy} />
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
