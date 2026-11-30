import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  change,
  communityAvailable,
  request,
  startLogin,
  type Account,
  type Content,
  type ContentKind,
  type Favorite,
} from '../../services/community';
import { ContentList } from './ContentList';
import { ContentActions } from './StallCommunity';
import { WindowEditor } from './WindowProfile';

const api = '/api/community';
const anonymous: Account = { user: null, loginAvailable: false, writes: false };

export function useAccount() {
  const [account, setAccount] = useState(anonymous);
  const [error, setError] = useState('');
  const [retry, reload] = useState(0);
  useEffect(() => {
    if (!communityAvailable()) return;
    const controller = new AbortController();
    setError('');
    request<Account>('/auth/session', { signal: controller.signal })
      .then(setAccount)
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause.message);
      });
    return () => controller.abort();
  }, [retry]);
  return { account, reload: () => reload((n) => n + 1), error };
}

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
  sessionError,
  reloadAccount,
  favoriteEpoch,
  reloadFavorites,
  openFavorite,
  onPublished,
}: {
  account: Account;
  sessionError: string;
  reloadAccount: () => void;
  favoriteEpoch: number;
  reloadFavorites: () => void;
  openFavorite: (favorite: Favorite) => void;
  onPublished: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<'favorites' | 'mine' | 'review' | 'windows'>('favorites');
  const [kind, setKind] = useState<ContentKind>('comments');
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState('');
  const [nickname, setNickname] = useState('');
  const [busy, setBusy] = useState(false);
  const staff = account.user?.role === 'admin' || account.user?.role === 'moderator';
  const refresh = () => setVersion((n) => n + 1);
  function open() {
    if (!account.user && account.loginAvailable) {
      startLogin();
      return;
    }
    setNickname(account.user?.nickname ?? '');
    setNotice('');
    setTab('favorites');
    reloadFavorites();
    dialog.current?.showModal();
  }
  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setNotice('');
    try {
      await action();
    } catch (error) {
      setNotice((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function save(event: FormEvent) {
    event.preventDefault();
    void perform(async () => {
      await change(`${api}/account`, 'PATCH', { nickname });
      reloadAccount();
      setNotice('昵称已保存。');
    });
  }
  function moderate(item: Content, status: string, takeDown = false) {
    void perform(async () => {
      await change(`${api}/review/${kind}/${item.id}`, 'PATCH', {
        status,
        revision: item.revision,
        ...(takeDown ? { remove: true } : {}),
      });
      refresh();
      setNotice('审核结果已保存。');
    });
  }
  function logout() {
    void perform(async () => {
      await change('/auth/logout', 'POST');
      dialog.current?.close();
      reloadAccount();
    });
  }
  return (
    <div className="header-account">
      <button className="account-entry" onClick={open}>
        {account.user?.nickname || '登录'}
      </button>
      <dialog
        ref={dialog}
        className="foodmap-dialog"
        aria-labelledby="account-title"
        onKeyDown={(event) => {
          if (event.key === 'Escape') event.stopPropagation();
        }}
      >
        <div className="community-buttons dialog-heading">
          <h2 id="account-title">{account.user ? '我的食光' : '登录'}</h2>
          <button onClick={() => dialog.current?.close()}>关闭</button>
        </div>
        {account.user ? (
          <>
            <form onSubmit={save} className="community-buttons">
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
                退出
              </button>
            </form>
            <div className="community-buttons">
              <button aria-pressed={tab === 'favorites'} onClick={() => setTab('favorites')}>
                收藏
              </button>
              <button
                aria-pressed={tab === 'mine'}
                onClick={() => {
                  setTab('mine');
                  setKind('comments');
                }}
              >
                我的审核结果
              </button>
              {staff && (
                <button
                  aria-pressed={tab === 'review'}
                  onClick={() => {
                    setTab('review');
                    setKind('comments');
                  }}
                >
                  审核
                </button>
              )}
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
                  dialog.current?.close();
                  openFavorite(row);
                }}
              />
            ) : tab === 'windows' ? (
              <AdminWindows onPublished={onPublished} />
            ) : (
              <>
                <div className="community-buttons">
                  <button aria-pressed={kind === 'comments'} onClick={() => setKind('comments')}>
                    评论
                  </button>
                  <button aria-pressed={kind === 'images'} onClick={() => setKind('images')}>
                    图片
                  </button>
                  <button aria-pressed={kind === 'reports'} onClick={() => setKind('reports')}>
                    举报
                  </button>
                </div>
                <ContentList
                  key={`${tab}:${kind}:${version}`}
                  path={`${api}/${tab}/${kind}`}
                  kind={kind}
                  refresh={version}
                  empty={tab === 'review' ? '暂无待处理内容。' : '暂无记录。'}
                  actions={(item) =>
                    account.writes &&
                    (tab === 'review' ? (
                      <div className="community-buttons">
                        <button
                          disabled={busy}
                          onClick={() =>
                            moderate(item, kind === 'reports' ? 'resolved' : 'approved')
                          }
                        >
                          {kind === 'reports' ? '标记已处理' : '公开'}
                        </button>
                        <button
                          disabled={busy}
                          onClick={() =>
                            moderate(item, kind === 'reports' ? 'dismissed' : 'rejected')
                          }
                        >
                          {kind === 'reports' ? '不予处理' : '驳回'}
                        </button>
                        {kind === 'reports' && (
                          <button disabled={busy} onClick={() => moderate(item, 'resolved', true)}>
                            撤下并处理
                          </button>
                        )}
                      </div>
                    ) : (
                      kind !== 'reports' && (
                        <ContentActions
                          item={item}
                          kind={kind}
                          account={account}
                          own
                          refresh={refresh}
                        />
                      )
                    ))
                  }
                />
              </>
            )}
          </>
        ) : (
          <p>
            {sessionError ||
              (account.loginAvailable ? '使用南京大学统一身份认证。' : '校园账号登录暂未开放。')}
            {sessionError && <button onClick={reloadAccount}>重试</button>}
            {account.loginAvailable && <button onClick={startLogin}>前往登录</button>}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
      </dialog>
    </div>
  );
}
