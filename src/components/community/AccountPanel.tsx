import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  change,
  communityAvailable,
  request,
  sessionRejected,
  startLogin,
  type Account,
  type AccountStats,
  type Favorite,
} from '../../services/community';
import { ContentList } from './ContentList';
import { ContentActions } from './StallCommunity';
import { readTextDraft, saveTextDraft } from './text-draft';
import { UserAvatar } from './UserAvatar';
import { WindowEditor } from './WindowProfile';
import { UiIcon } from '../UiIcon';

const api = '/api/community';
const anonymous: Account = { user: null, loginAvailable: false, loginMode: null, writes: false, expiresAt: null };
const sessionKey = 'foodmap:was-signed-in';
const expiredNotice = '登录会话已过期，请重新登录。';

function rememberSession(signedIn: boolean) {
  try {
    if (signedIn) sessionStorage.setItem(sessionKey, '1');
    else sessionStorage.removeItem(sessionKey);
  } catch {
    // The current tab can still track session changes in memory.
  }
}

export function useAccount() {
  const [account, setAccount] = useState(anonymous);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(communityAvailable);
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);
  const reload = useCallback(() => setRetry((n) => n + 1), []);
  const sessionRequest = useRef<AbortController | null>(null);
  const wasSignedIn = useRef(false);
  useEffect(() => {
    if (!communityAvailable()) return;
    try {
      wasSignedIn.current = sessionStorage.getItem(sessionKey) === '1';
    } catch {
      // This tab has no persisted session history.
    }
  }, []);
  const clearUser = useCallback(() => {
    wasSignedIn.current = false;
    rememberSession(false);
    setAccount((session) => ({ ...session, user: null, expiresAt: null }));
  }, []);
  const expireSession = useCallback(() => {
    if (!wasSignedIn.current) return;
    sessionRequest.current?.abort();
    clearUser();
    setNotice(expiredNotice);
    reload();
  }, [clearUser, reload]);
  useEffect(() => {
    if (!communityAvailable()) return;
    const onReturn = (event: PageTransitionEvent) => {
      if (event.persisted) reload();
    };
    const onFocus = () => {
      if (wasSignedIn.current) reload();
    };
    window.addEventListener('pageshow', onReturn);
    window.addEventListener('focus', onFocus);
    window.addEventListener(sessionRejected, expireSession);
    return () => {
      window.removeEventListener('pageshow', onReturn);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener(sessionRejected, expireSession);
    };
  }, [expireSession, reload]);
  useEffect(() => {
    if (!account.expiresAt) return;
    const remaining = Date.parse(account.expiresAt) - Date.now();
    if (!Number.isFinite(remaining)) return;
    const timeout = window.setTimeout(reload, Math.max(1000, remaining + 1000));
    return () => window.clearTimeout(timeout);
  }, [account.expiresAt, reload]);
  useEffect(() => {
    if (!communityAvailable()) return;
    const controller = new AbortController();
    sessionRequest.current = controller;
    setLoading(true);
    setError('');
    request<Account>('/auth/session', { signal: controller.signal })
      .then((session) => {
        if (controller.signal.aborted) return;
        const signedIn = !!session.user;
        if (wasSignedIn.current && !signedIn) setNotice(expiredNotice);
        if (signedIn) setNotice('');
        wasSignedIn.current = signedIn;
        rememberSession(signedIn);
        setAccount(session);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [retry]);
  async function logout() {
    await change('/auth/logout', 'POST');
    sessionRequest.current?.abort();
    clearUser();
    setNotice('已退出仙林食光。');
    setError('');
    setLoading(false);
  }
  return { account, reload, error, loading, logout, notice, dismissNotice: () => setNotice('') };
}

export type AccountView = 'account' | 'login';

function FavoriteList({
  epoch,
  choose,
  reload,
}: {
  epoch: number;
  choose: (row: Favorite) => void;
  reload: () => void;
}) {
  const [favorites, setFavorites] = useState<Favorite[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    request<{ items: Favorite[] }>(`${api}/favorites`, { signal: controller.signal })
      .then((data) => setFavorites(data.items))
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause.message);
      });
    return () => controller.abort();
  }, [epoch]);
  async function remove(id: string) {
    try {
      await change(`${api}/stalls/${encodeURIComponent(id)}/favorites`, 'DELETE');
      reload();
    } catch (cause) {
      setError((cause as Error).message);
    }
  }
  return (
    <div className="xhs-fav-grid">
      {error && (
        <p className="community-error xhs-grid-span" role="alert">
          {error} <button onClick={reload}>重试</button>
        </p>
      )}
      {!error && !favorites && (
        <p className="xhs-grid-span" role="status">
          加载收藏中…
        </p>
      )}
      {favorites?.length === 0 && (
        <p className="community-empty xhs-grid-span">还没有收藏窗口，去地图上逛逛吧～</p>
      )}
      {favorites?.map((row) => (
        <article className="xhs-fav-card" key={row.id}>
          <div className="xhs-fav-body">
            <span className="xhs-fav-place">
              <UiIcon name="pin" size={13} />
              {row.venueName || '仙林校区'} {row.floorName || ''}
            </span>
            {row.available ? (
              <button type="button" className="xhs-fav-title" onClick={() => choose(row)}>
                {row.name}
              </button>
            ) : (
              <p className="xhs-fav-title is-offline">{row.name ?? '窗口已下线'}</p>
            )}
          </div>
          <div className="xhs-fav-footer">
            {row.available && (
              <button type="button" className="xhs-fav-go" onClick={() => choose(row)}>
                查看窗口
                <UiIcon name="arrow-right" size={13} />
              </button>
            )}
            <button type="button" className="xhs-text-btn" onClick={() => void remove(row.id)}>
              取消收藏
            </button>
          </div>
        </article>
      ))}
    </div>
  );
}

function AdminWindows({ onPublished, draftScope }: { onPublished: () => void; draftScope: string }) {
  const [rows, setRows] = useState<{ id: string; name: string; active: boolean }[] | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [id, setId] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    request<{ items: NonNullable<typeof rows> }>(`${api}/admin/stalls`, {
      signal: controller.signal,
    })
      .then(({ items }) => setRows(items))
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause.message);
      });
    return () => controller.abort();
  }, [retry]);
  return (
    <section className="window-editor">
      {error && (
        <p role="alert">
          {error} <button onClick={() => setRetry((n) => n + 1)}>重试</button>
        </p>
      )}
      {rows ? (
        <label>
          窗口{' '}
          <select value={id} onChange={(e) => setId(e.target.value)}>
            <option value="">选择窗口</option>
            {rows.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name} · {row.id}
                {row.active ? '' : '（已下线）'}
              </option>
            ))}
          </select>
        </label>
      ) : (
        !error && <p role="status">加载窗口中…</p>
      )}
      {id && (
        <WindowEditor
          key={id}
          id={id}
          draftScope={draftScope}
          onPublished={() => {
            onPublished();
            setRetry((n) => n + 1);
          }}
        />
      )}
    </section>
  );
}

export function AccountPanel({
  account,
  view,
  onOpen,
  onClose,
  sessionLoading,
  sessionError,
  sessionNotice,
  loginError,
  prepareLogin,
  reloadAccount,
  logoutAccount,
  favoriteEpoch,
  reloadFavorites,
  openFavorite,
  openComment,
  onPublished,
  onContentChange,
  stallName,
}: {
  account: Account;
  view: AccountView | null;
  onOpen: () => void;
  onClose: () => void;
  sessionLoading: boolean;
  sessionError: string;
  sessionNotice: string;
  loginError: string;
  prepareLogin: () => Promise<void>;
  reloadAccount: () => void;
  logoutAccount: () => Promise<void>;
  favoriteEpoch: number;
  reloadFavorites: () => void;
  openFavorite: (favorite: Favorite) => void;
  openComment: (stallId: string, commentId: string, single?: boolean) => void;
  onPublished: () => void;
  onContentChange: () => void;
  stallName: (id: string) => string | undefined;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const avatarInput = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<'mine' | 'replies' | 'favorites' | 'windows'>('mine');
  const [version, setVersion] = useState(0);
  const [stats, setStats] = useState<AccountStats | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [nickname, setNickname] = useState('');
  const [busy, setBusy] = useState(false);
  const mockLogin = account.loginMode === 'mock';
  const nicknameDraftKey = account.user ? `foodmap:nickname:${account.user.draftScope}` : null;

  const refresh = () => {
    setVersion((n) => n + 1);
    onContentChange();
  };

  useEffect(() => {
    if (!view) {
      dialog.current?.close();
      return;
    }
    setNotice(null);
    setEditingName(false);
    setTab('mine');
    if (!dialog.current?.open) dialog.current?.showModal();
  }, [view]);

  useEffect(() => {
    const draft = view && nicknameDraftKey ? readTextDraft(nicknameDraftKey) : null;
    setEditingName(draft !== null);
    setNickname(draft ?? account.user?.nickname ?? '');
  }, [view, nicknameDraftKey, account.user?.nickname]);

  useEffect(() => {
    if (!notice || notice.error) return;
    const timer = window.setTimeout(() => setNotice(null), 2500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!view || !account.user) return;
    const controller = new AbortController();
    request<AccountStats>(`${api}/account/stats`, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setStats(data);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [view, account.user, version, favoriteEpoch]);

  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setNotice(null);
    try {
      await action();
    } catch (error) {
      setNotice({ text: (error as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    void perform(async () => {
      await change(`${api}/account`, 'PATCH', { nickname });
      if (nicknameDraftKey) saveTextDraft(nicknameDraftKey, null);
      reloadAccount();
      onContentChange();
      setEditingName(false);
      setNotice({ text: '昵称已更新。' });
    });
  }

  function handleAvatarChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    void perform(async () => {
      const form = new FormData();
      form.set('avatar', file);
      await request<{ avatarId: string }>(`${api}/account/avatar`, { method: 'PUT', body: form });
      reloadAccount();
      refresh();
      setNotice({ text: '头像已更新。' });
    });
  }

  function resetAvatar() {
    void perform(async () => {
      await change(`${api}/account/avatar`, 'DELETE');
      reloadAccount();
      refresh();
      setNotice({ text: '已恢复默认头像。' });
    });
  }

  function logout() {
    void perform(async () => {
      await logoutAccount();
      onClose();
    });
  }

  return (
    <div className="header-account">
      <button className="account-entry" aria-haspopup="dialog" onClick={onOpen}>
        {account.user ? (
          <UserAvatar
            avatarColor={account.user.avatarColor}
            avatarId={account.user.avatarId}
            size={24}
          />
        ) : (
          <UiIcon name="user" size={16} />
        )}
        <span>{account.user?.nickname || '登录'}</span>
      </button>
      <dialog
        ref={dialog}
        className={`foodmap-dialog${account.user ? ' xhs-profile-dialog' : ' login-dialog'}`}
        aria-labelledby="account-title"
        onClose={() => {
          if (!dialog.current?.open) onClose();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') event.stopPropagation();
        }}
      >
        <div className="community-buttons dialog-heading">
          <h2 id="account-title">
            {account.user ? '个人主页' : mockLogin ? '本地模拟登录' : '登录仙林食光'}
          </h2>
          <button type="button" className="xhs-close-btn" aria-label="关闭账号面板" onClick={onClose}>
            <UiIcon name="close" size={18} />
          </button>
        </div>
        <div className="xhs-profile-scroll">
        {view &&
          (account.user ? (
            <div className="xhs-profile">
              <section className="xhs-profile-hero">
                <div className="xhs-avatar-column">
                  <button
                    type="button"
                    className="xhs-avatar-uploader"
                    disabled={busy || !account.writes}
                    aria-label="上传或更换头像"
                    onClick={() => avatarInput.current?.click()}
                  >
                    <UserAvatar
                      avatarColor={account.user.avatarColor}
                      avatarId={account.user.avatarId}
                      size={84}
                    />
                    {account.writes && (
                      <span className="xhs-avatar-badge" aria-hidden="true">
                        <UiIcon name="camera" size={14} />
                      </span>
                    )}
                  </button>
                  <input
                    ref={avatarInput}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    hidden
                    onChange={handleAvatarChange}
                  />
                  {account.writes && account.user.avatarId && (
                    <button
                      type="button"
                      className="xhs-avatar-reset"
                      disabled={busy}
                      onClick={resetAvatar}
                    >
                      恢复默认
                    </button>
                  )}
                </div>

                <div className="xhs-profile-meta">
                  {editingName ? (
                    <form onSubmit={save} className="xhs-name-form">
                      <input
                        value={nickname}
                        onChange={(e) => {
                          setNickname(e.target.value);
                          if (nicknameDraftKey) saveTextDraft(nicknameDraftKey, e.target.value);
                        }}
                        maxLength={80}
                        required
                        autoFocus
                        aria-label="新昵称"
                      />
                      <button className="xhs-send-pill" disabled={busy || !nickname.trim()}>
                        保存
                      </button>
                      <button
                        type="button"
                        className="xhs-text-btn"
                        disabled={busy}
                        onClick={() => {
                          if (nicknameDraftKey) saveTextDraft(nicknameDraftKey, null);
                          setNickname(account.user?.nickname ?? '');
                          setEditingName(false);
                        }}
                      >
                        取消
                      </button>
                    </form>
                  ) : (
                    <div className="xhs-name-row">
                      <h3 className="xhs-profile-name">{account.user.nickname}</h3>
                      {account.writes && (
                        <button
                          type="button"
                          className="xhs-edit-chip"
                          disabled={busy}
                          onClick={() => setEditingName(true)}
                        >
                          编辑昵称
                        </button>
                      )}
                      <button
                        type="button"
                        className="xhs-logout-btn"
                        disabled={busy}
                        onClick={logout}
                      >
                        退出登录
                      </button>
                    </div>
                  )}

                  {account.user.campusAccount && (
                    <p className="xhs-campus-account">
                      南大账号 <bdi>{account.user.campusAccount}</bdi><small>仅自己可见</small>
                    </p>
                  )}
                  <div className="xhs-profile-stats">
                    <span>
                      <strong>{stats?.comments ?? 0}</strong> 评论
                    </span>
                    <span>
                      <strong>{stats?.favorites ?? 0}</strong> 收藏
                    </span>
                    <span>
                      <strong>{stats?.receivedLikes ?? 0}</strong> 获赞
                    </span>
                  </div>
                </div>
              </section>

              <div className="xhs-profile-tabs" role="tablist" aria-label="主页分区">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'mine'}
                  aria-pressed={tab === 'mine'}
                  onClick={() => setTab('mine')}
                >
                  评论
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'replies'}
                  aria-pressed={tab === 'replies'}
                  onClick={() => setTab('replies')}
                >
                  回复
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'favorites'}
                  aria-pressed={tab === 'favorites'}
                  onClick={() => setTab('favorites')}
                >
                  收藏
                </button>
                {account.user.role === 'admin' && account.writes && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'windows'}
                    aria-pressed={tab === 'windows'}
                    onClick={() => setTab('windows')}
                  >
                    窗口维护
                  </button>
                )}
              </div>

              <div className="xhs-profile-content">
                {tab === 'favorites' ? (
                  <FavoriteList
                    epoch={favoriteEpoch}
                    reload={() => {
                      reloadFavorites();
                      setVersion((n) => n + 1);
                    }}
                    choose={(row) => {
                      onClose();
                      openFavorite(row);
                    }}
                  />
                ) : tab === 'windows' ? (
                  <AdminWindows onPublished={onPublished} draftScope={account.user.draftScope} />
                ) : tab === 'replies' ? (
                  <ContentList
                    key={`replies:${account.user.draftScope}`}
                    path={`${api}/mine/replies`}
                    kind="comments"
                    layout="inbox"
                    label="收到的回复"
                    empty="暂时还没有收到回复。"
                    account={account}
                    stallName={stallName}
                    onSelectCard={(item) => {
                      if (!item.stallId) return;
                      onClose();
                      openComment(item.stallId, item.id, true);
                    }}
                  />
                ) : (
                  <ContentList
                    key={version}
                    path={`${api}/mine/comments`}
                    kind="comments"
                    layout="cards"
                    stallName={stallName}
                    onSelectCard={(item) => {
                      if (!item.stallId) return;
                      onClose();
                      openComment(item.stallId, item.id);
                    }}
                    empty="还没有发表过评论，去窗口下分享第一条评价吧～"
                    actions={(item) => (
                      <ContentActions item={item} account={account} refresh={refresh} />
                    )}
                  />
                )}
              </div>
            </div>
          ) : (
            <div className="login-content">
              {loginError && !busy && <p className="community-error" role="alert">{loginError}</p>}
              {sessionNotice && <p role="status">{sessionNotice}</p>}
              {sessionLoading ? (
                <p role="status">正在检查登录状态…</p>
              ) : sessionError ? (
                <>
                  <p className="community-error" role="alert">
                    {sessionError}
                  </p>
                  <button onClick={reloadAccount}>重试</button>
                </>
              ) : account.loginAvailable ? (
                <>
                  <p>
                    {mockLogin ? '使用本地测试账号体验评论、收藏和个人主页。' : '登录将在南京大学统一身份认证页面完成。'}
                  </p>
                  {view === 'login' && <p>登录后可回到这个窗口，继续编辑评论草稿。</p>}
                  <button
                    className="community-primary"
                    disabled={busy}
                    onClick={() => void perform(async () => {
                      await prepareLogin();
                      await startLogin();
                    })}
                  >
                    {busy ? '正在跳转…' : mockLogin ? '使用测试账号登录' : '使用统一身份认证'}
                    <UiIcon name="arrow-right" size={16} />
                  </button>
                </>
              ) : (
                <p>校园账号登录暂未开放。</p>
              )}
              <p className="login-privacy">请诸君放心，本网站不采用实名制，不向其他用户展示任何私人信息</p>
            </div>
          ))}
        {notice && (
          <p
            className={notice.error ? 'community-error' : 'community-notice'}
            role={notice.error ? 'alert' : 'status'}
          >
            {notice.text}
          </p>
        )}
        </div>
      </dialog>
    </div>
  );
}
