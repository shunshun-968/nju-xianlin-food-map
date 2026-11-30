import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  change,
  communityAvailable,
  mockLogin,
  request,
  startLogin,
  type Account,
  type Favorite,
} from '../../services/community';
import { ContentList } from './ContentList';
import { ContentActions } from './StallCommunity';
import { WindowEditor } from './WindowProfile';
import { UiIcon } from '../UiIcon';

const api = '/api/community';
const anonymous: Account = { user: null, loginAvailable: false, writes: false };

export function useAccount() {
  const [account, setAccount] = useState(anonymous);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(communityAvailable);
  const [retry, reload] = useState(0);
  const sessionRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!communityAvailable()) return;
    const onReturn = (event: PageTransitionEvent) => {
      if (event.persisted) reload((n) => n + 1);
    };
    window.addEventListener('pageshow', onReturn);
    return () => window.removeEventListener('pageshow', onReturn);
  }, []);
  useEffect(() => {
    if (!communityAvailable()) return;
    const controller = new AbortController();
    sessionRequest.current = controller;
    setLoading(true);
    setError('');
    request<Account>('/auth/session', { signal: controller.signal })
      .then((session) => {
        if (!controller.signal.aborted) setAccount(session);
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
    setAccount((session) => ({ ...session, user: null }));
    setError('');
    setLoading(false);
  }
  return { account, reload: () => reload((n) => n + 1), error, loading, logout };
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
    <div className="community-feed">
      {error && (
        <p role="alert">
          {error} <button onClick={reload}>重试</button>
        </p>
      )}
      {!error && !favorites && <p role="status">加载收藏中…</p>}
      {favorites?.length === 0 && <p>暂无收藏。</p>}
      {favorites?.map((row) => (
        <article className="community-item" key={row.id}>
          {row.available ? (
            <button onClick={() => choose(row)}>
              {row.name} · {row.venueName} {row.floorName}
            </button>
          ) : (
            <p>{row.name ?? '窗口已下线'}</p>
          )}
          <button onClick={() => void remove(row.id)}>移除收藏</button>
        </article>
      ))}
    </div>
  );
}

function AdminWindows({ onPublished }: { onPublished: () => void }) {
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
  reloadAccount,
  logoutAccount,
  favoriteEpoch,
  reloadFavorites,
  openFavorite,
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
  reloadAccount: () => void;
  logoutAccount: () => Promise<void>;
  favoriteEpoch: number;
  reloadFavorites: () => void;
  openFavorite: (favorite: Favorite) => void;
  onPublished: () => void;
  onContentChange: () => void;
  stallName: (id: string) => string | undefined;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<'favorites' | 'mine' | 'windows'>('favorites');
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [nickname, setNickname] = useState('');
  const [busy, setBusy] = useState(false);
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
    setTab('favorites');
    if (!dialog.current?.open) dialog.current?.showModal();
  }, [view]);
  useEffect(() => {
    setNickname(account.user?.nickname ?? '');
  }, [view, account.user?.nickname]);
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
      reloadAccount();
      setNotice({ text: '昵称已保存。' });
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
        <UiIcon name="user" size={16} />
        <span>{account.user?.nickname || '登录'}</span>
      </button>
      <dialog
        ref={dialog}
        className={`foodmap-dialog${account.user ? '' : ' login-dialog'}`}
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
            {account.user ? '我的食光' : mockLogin ? '模拟登录' : '校园账号登录'}
          </h2>
          <button type="button" aria-label="关闭账号面板" onClick={onClose}>
            <UiIcon name="close" size={18} />
          </button>
        </div>
        {view &&
          (account.user ? (
            <>
              <form onSubmit={save} className="account-settings">
                <label>
                  昵称{' '}
                  <input
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                    maxLength={80}
                    required
                  />
                </label>
                {account.writes && <button disabled={busy}>保存</button>}
                <button type="button" disabled={busy} onClick={logout}>
                  退出登录
                </button>
              </form>
              <div className="community-buttons account-nav">
                <button aria-pressed={tab === 'favorites'} onClick={() => setTab('favorites')}>
                  收藏
                </button>
                <button aria-pressed={tab === 'mine'} onClick={() => setTab('mine')}>
                  我的评论
                </button>
                {account.user.role === 'admin' && account.writes && (
                  <button aria-pressed={tab === 'windows'} onClick={() => setTab('windows')}>
                    窗口维护
                  </button>
                )}
              </div>
              {tab === 'favorites' ? (
                <FavoriteList
                  epoch={favoriteEpoch}
                  reload={reloadFavorites}
                  choose={(row) => {
                    onClose();
                    openFavorite(row);
                  }}
                />
              ) : tab === 'windows' ? (
                <AdminWindows onPublished={onPublished} />
              ) : (
                <ContentList
                  key={version}
                  path={`${api}/mine/comments`}
                  kind="comments"
                  stallName={stallName}
                  empty="还没有发表过评论。"
                  actions={(item) => (
                    <ContentActions item={item} account={account} refresh={refresh} />
                  )}
                />
              )}
            </>
          ) : (
            <div className="login-content">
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
                    {mockLogin ? '使用本地测试账号「仙林体验员」。' : '使用南京大学统一身份认证。'}
                  </p>
                  {view === 'login' && <p>登录后可回到这个窗口，继续编辑评论草稿。</p>}
                  <button
                    className="community-primary"
                    disabled={busy}
                    onClick={() => void perform(startLogin)}
                  >
                    {busy ? '正在登录…' : mockLogin ? '使用测试账号登录' : '前往统一身份认证'}
                    <UiIcon name="arrow-right" size={16} />
                  </button>
                </>
              ) : (
                <p>校园账号登录暂未开放。</p>
              )}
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
      </dialog>
    </div>
  );
}
