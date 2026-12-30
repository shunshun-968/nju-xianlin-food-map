import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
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
import { readTextDraft, saveTextDraft } from './text-draft';
import { UserAvatar } from './UserAvatar';
import { UiIcon } from '../UiIcon';

const ContentList = lazy(() => import('./ContentList').then((module) => ({ default: module.ContentList })));
const MessageList = lazy(() => import('./MessageList').then((module) => ({ default: module.MessageList })));
const ContentActions = lazy(() => import('./StallCommunity').then((module) => ({ default: module.ContentActions })));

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
              <button type="button" className="xhs-fav-go" aria-label="查看窗口" onClick={() => choose(row)}>
                <span className="xhs-fav-action-label"><span>查看</span><span>窗口</span></span>
                <UiIcon name="arrow-right" size={13} />
              </button>
            )}
            <button type="button" className="xhs-text-btn" aria-label="取消收藏" onClick={() => void remove(row.id)}>
              <span className="xhs-fav-action-label"><span>取消</span><span>收藏</span></span>
            </button>
          </div>
        </article>
      ))}
    </div>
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
  onOpenAdmin,
  onFeedback,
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
  onOpenAdmin: () => void;
  onFeedback?: () => void;
  onContentChange: () => void;
  stallName: (id: string) => string | undefined;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const avatarInput = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<'mine' | 'messages' | 'favorites'>('mine');
  const [version, setVersion] = useState(0);
  const [stats, setStats] = useState<AccountStats | null>(null);
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [editingName, setEditingName] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [nickname, setNickname] = useState('');
  const [busy, setBusy] = useState(false);
  const mockLogin = account.loginMode === 'mock';
  const nicknameDraftKey = account.user ? `foodmap:nickname:${account.user.draftScope}` : null;
  const userDraftScope = account.user?.draftScope ?? null;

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
    if (!userDraftScope || !communityAvailable()) {
      setUnreadMessages(0);
      return;
    }
    let active = true;
    let currentController: AbortController | null = null;
    const fetchUnread = () => {
      currentController?.abort();
      const controller = new AbortController();
      currentController = controller;
      request<{ unread: number }>(`${api}/mine/messages/unread`, { signal: controller.signal })
        .then((data) => {
          if (active && !controller.signal.aborted) {
            setUnreadMessages(data.unread ?? 0);
          }
        })
        .catch(() => {});
    };
    fetchUnread();
    const onFocus = () => fetchUnread();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') fetchUnread();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    const interval = window.setInterval(fetchUnread, 30_000);
    return () => {
      active = false;
      currentController?.abort();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(interval);
    };
  }, [userDraftScope, version]);

  useEffect(() => {
    if (!view || !account.user) return;
    const controller = new AbortController();
    request<AccountStats>(`${api}/account/stats`, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) {
          setStats(data);
          if (typeof data.unreadMessages === 'number') setUnreadMessages(data.unreadMessages);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [view, account.user, version, favoriteEpoch]);

  const handleMessagesLoaded = useCallback(
    (loadedUnread: number) => {
      if (!account.user || !account.writes) return;
      if (loadedUnread <= 0 && unreadMessages <= 0) return;
      void change<{ ok: boolean; unread: number }>(`${api}/mine/messages/read`, 'POST')
        .then((res) => setUnreadMessages(res.unread ?? 0))
        .catch(() => {});
    },
    [account.user, account.writes, unreadMessages],
  );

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
      <button
        className="account-entry"
        aria-haspopup="dialog"
        aria-label={
          account.user && unreadMessages > 0
            ? `${account.user.nickname}，有 ${unreadMessages} 条未读消息`
            : undefined
        }
        onClick={onOpen}
      >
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
        {account.user && unreadMessages > 0 && (
          <span className="account-unread-dot" aria-hidden="true" />
        )}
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
                      {account.user.role === 'admin' && (
                        <button className="xhs-edit-chip" type="button" aria-haspopup="dialog"
                          onClick={() => { dialog.current?.close(); onClose(); onOpenAdmin(); }}>
                          管理后台
                        </button>
                      )}
                      {onFeedback && (
                        <button
                          type="button"
                          className="xhs-edit-chip"
                          aria-haspopup="dialog"
                          disabled={busy}
                          onClick={() => {
                            dialog.current?.close();
                            onClose();
                            onFeedback();
                          }}
                        >
                          意见反馈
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
                  className="xhs-tab-with-badge"
                  aria-selected={tab === 'messages'}
                  aria-pressed={tab === 'messages'}
                  onClick={() => setTab('messages')}
                >
                  <span>消息</span>
                  {unreadMessages > 0 && (
                    <span
                      className="xhs-tab-unread-badge"
                      aria-label={`${unreadMessages} 条未读消息`}
                    >
                      {unreadMessages > 99 ? '99+' : unreadMessages}
                    </span>
                  )}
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
              </div>

              <div className="xhs-profile-content">
                <Suspense fallback={<p role="status">正在加载个人内容…</p>}>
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
                ) : tab === 'messages' ? (
                  <MessageList
                    key={`messages:${account.user.draftScope}:${version}`}
                    account={account}
                    stallName={stallName}
                    onLoaded={handleMessagesLoaded}
                    onSelect={(item) => {
                      if (item.kind === 'moderation') return;
                      onClose();
                      openComment(item.stallId, item.commentId, true);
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
                </Suspense>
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
              <p className="login-privacy">
                <span>请诸君放心，本网站不采用实名制，</span>
                <span>不向其他用户展示任何私人信息</span>
              </p>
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
