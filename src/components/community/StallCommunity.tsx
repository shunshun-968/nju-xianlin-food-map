import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  change,
  request,
  startLogin,
  type Account,
  type Content,
  type ContentKind,
} from '../../services/community';
import { ContentList } from './ContentList';

const api = '/api/community';
type State = { likes: number; liked: boolean; saved: boolean };

export function ContentActions({
  item,
  kind,
  account,
  own = item.own,
  refresh,
}: {
  item: Content;
  kind: 'comments' | 'images';
  account: Account;
  own?: boolean;
  refresh: () => void;
}) {
  const [mode, setMode] = useState<'edit' | 'report' | 'delete' | null>(null);
  const [value, setValue] = useState('');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  if (!account.writes) return null;
  function open(next: 'edit' | 'report' | 'delete') {
    if (!account.user) {
      if (account.loginAvailable) startLogin();
      return;
    }
    setFeedback('');
    setValue(next === 'edit' ? (item.body ?? '') : '');
    setMode(next);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFeedback('');
    try {
      if (mode === 'report') {
        await change(`${api}/reports`, 'POST', { kind, id: item.id, reason: value });
        setFeedback('举报已提交。');
      } else {
        await change(
          `${api}/${kind}/${item.id}`,
          mode === 'edit' ? 'PATCH' : 'DELETE',
          mode === 'edit' ? { body: value } : undefined,
        );
        refresh();
      }
      setMode(null);
    } catch (error) {
      setFeedback((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="community-actions">
      {own ? (
        <>
          {kind === 'comments' && <button onClick={() => open('edit')}>编辑</button>}
          <button onClick={() => open('delete')}>删除</button>
        </>
      ) : (
        <button onClick={() => open('report')}>举报</button>
      )}
      {mode && (
        <form onSubmit={submit}>
          {mode === 'delete' ? (
            <p>确认删除这条内容？</p>
          ) : (
            <label>
              {mode === 'edit' ? '修改评论' : '举报原因'}
              <textarea
                required
                value={value}
                maxLength={mode === 'edit' ? 2000 : 1000}
                onChange={(e) => setValue(e.target.value)}
              />
            </label>
          )}
          <button disabled={busy}>{mode === 'delete' ? '确认删除' : '提交'}</button>
          <button type="button" onClick={() => setMode(null)}>
            取消
          </button>
        </form>
      )}
      {feedback && <p role="status">{feedback}</p>}
    </div>
  );
}

export function StallCommunity({
  stallId,
  account,
  onFavorite,
}: {
  stallId: string;
  account: Account;
  onFavorite: () => void;
}) {
  const path = `${api}/stalls/${encodeURIComponent(stallId)}`;
  const draftKey = `foodmap:comment:${stallId}`;
  const [draft, setDraft] = useState(() => {
    try {
      return sessionStorage.getItem(draftKey) || '';
    } catch {
      return '';
    }
  });
  const [state, setState] = useState<State | null>(null);
  const [tab, setTab] = useState<'comments' | 'images'>('comments');
  const [refresh, setRefresh] = useState(0);
  const [stateError, setStateError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const accountUser = account.user?.nickname;
  const upload = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    setStateError('');
    request<State>(`${path}/state`, { signal: controller.signal })
      .then(setState)
      .catch((error) => {
        if (!controller.signal.aborted) setStateError(error.message);
      });
    return () => controller.abort();
  }, [path, accountUser, refresh]);
  function saveDraft(value: string) {
    setDraft(value);
    try {
      if (value) sessionStorage.setItem(draftKey, value);
      else sessionStorage.removeItem(draftKey);
    } catch {
      /* Current draft remains in memory. */
    }
  }
  async function interact(action: () => Promise<void>) {
    if (!account.user) {
      if (account.loginAvailable) startLogin();
      else setFeedback('校园账号登录暂未开放。');
      return;
    }
    if (!account.writes) {
      setFeedback('互动暂未开放。');
      return;
    }
    setFeedback('');
    setBusy(true);
    try {
      await action();
      setRefresh((n) => n + 1);
    } catch (error) {
      setFeedback((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function toggle(kind: 'likes' | 'favorites', selected: boolean) {
    void interact(async () => {
      await change(`${path}/${kind}`, selected ? 'DELETE' : 'PUT');
      if (kind === 'favorites') onFavorite();
    });
  }
  function sendComment(event: FormEvent) {
    event.preventDefault();
    void interact(async () => {
      await change(`${path}/comments`, 'POST', { body: draft });
      saveDraft('');
      setFeedback('评论已提交审核。');
    });
  }
  function sendPhoto(file: File) {
    void interact(async () => {
      await request(`${path}/images`, {
        method: 'POST',
        headers: { 'Content-Type': file.type },
        body: file,
      });
      setFeedback('图片已提交审核。');
    });
  }
  function selectPhoto() {
    if (account.user && account.writes) upload.current?.click();
    else void interact(async () => {});
  }

  const selected = tab as Exclude<ContentKind, 'reports'>;
  return (
    <section className="stall-community" aria-label="窗口互动">
      <div className="community-buttons">
        <button
          aria-pressed={state?.liked ?? false}
          disabled={busy || (!state && !!account.user)}
          onClick={() => toggle('likes', state?.liked ?? false)}
        >
          {state?.liked ? '取消点赞' : '点赞'}
          {state ? ` ${state.likes}` : ''}
        </button>
        <button
          aria-pressed={state?.saved ?? false}
          disabled={busy || (!state && !!account.user)}
          onClick={() => toggle('favorites', state?.saved ?? false)}
        >
          {state?.saved ? '取消收藏' : '收藏'}
        </button>
      </div>
      {stateError && (
        <p role="alert">
          {stateError} <button onClick={() => setRefresh((n) => n + 1)}>重试</button>
        </p>
      )}
      <div className="community-buttons">
        <button aria-pressed={tab === 'comments'} onClick={() => setTab('comments')}>
          评论
        </button>
        <button aria-pressed={tab === 'images'} onClick={() => setTab('images')}>
          用户图片
        </button>
      </div>
      <ContentList
        key={`${selected}:${refresh}`}
        path={`${path}/${selected}`}
        kind={selected}
        refresh={refresh}
        empty={tab === 'comments' ? '暂无公开评论。' : '暂无公开图片。'}
        actions={(item) => (
          <ContentActions
            item={item}
            kind={selected}
            account={account}
            refresh={() => setRefresh((n) => n + 1)}
          />
        )}
      />
      {tab === 'comments' ? (
        <form onSubmit={sendComment}>
          <label>
            发表评论{' '}
            <textarea
              maxLength={2000}
              value={draft}
              required
              onChange={(e) => saveDraft(e.target.value)}
            />
          </label>
          <button disabled={busy}>{account.user ? '提交审核' : '登录后发表'}</button>
        </form>
      ) : (
        <>
          <input
            ref={upload}
            type="file"
            hidden
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) sendPhoto(file);
            }}
          />
          <button disabled={busy} onClick={selectPhoto}>
            {account.user ? '上传图片' : '登录后上传'}
          </button>
        </>
      )}
      {feedback && <p role="status">{feedback}</p>}
    </section>
  );
}
