import { useEffect, useRef, useState, type FormEvent } from 'react';
import { change, request, type Account, type Content } from '../../services/community';
import { UiIcon } from '../UiIcon';
import { CommentPhotos } from './CommentPhotos';
import { ContentList } from './ContentList';
import { readPhotoDraft, writePhotoDraft } from './photo-draft';

const api = '/api/community';
type State = { likes: number; liked: boolean; saved: boolean };

export function ContentActions({
  item,
  account,
  refresh,
}: {
  item: Content;
  account: Account;
  refresh: () => void;
}) {
  const [mode, setMode] = useState<'edit' | 'delete' | null>(null);
  const [value, setValue] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  if (!account.user || !account.writes) return null;

  function open(next: 'edit' | 'delete') {
    setFailure('');
    setValue(item.body ?? '');
    setMode(next);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFailure('');
    try {
      await change(
        `${api}/comments/${item.id}`,
        mode === 'edit' ? 'PATCH' : 'DELETE',
        mode === 'edit' ? { body: value.trim() } : undefined,
      );
      setMode(null);
      refresh();
    } catch (error) {
      setFailure((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="community-actions">
      <button type="button" disabled={busy} onClick={() => open('edit')}>
        编辑
      </button>
      <button type="button" disabled={busy} onClick={() => open('delete')}>
        删除
      </button>
      {mode && (
        <form className="community-action-form" onSubmit={submit}>
          {mode === 'delete' ? (
            <p>删除此评论及其配图？</p>
          ) : (
            <label>
              修改评论
              <textarea
                required
                disabled={busy}
                value={value}
                maxLength={2000}
                onChange={(event) => setValue(event.target.value)}
              />
            </label>
          )}
          <button
            className="community-primary"
            disabled={busy || (mode === 'edit' && !value.trim())}
          >
            {mode === 'delete' ? '确认删除' : '保存并公开'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setMode(null);
              setFailure('');
            }}
          >
            取消
          </button>
          {failure && (
            <p className="community-error" role="alert">
              {failure}
            </p>
          )}
        </form>
      )}
    </div>
  );
}

export function StallCommunity({
  stallId,
  account,
  mobile,
  expanded,
  writing,
  expandDetail,
  onWritingChange,
  onLogin,
  onFavorite,
  favoriteEpoch,
  contentEpoch,
}: {
  stallId: string;
  account: Account;
  mobile: boolean;
  expanded: boolean;
  writing: boolean;
  expandDetail: () => void;
  onWritingChange: (writing: boolean) => void;
  onLogin: (forComment?: boolean) => void;
  onFavorite: () => void;
  favoriteEpoch: number;
  contentEpoch: number;
}) {
  const path = `${api}/stalls/${encodeURIComponent(stallId)}`;
  const draftKey = `foodmap:comment:${stallId}`;
  const photoKey = `${draftKey}:photos`;
  const [draft, setDraft] = useState(() => {
    try {
      return sessionStorage.getItem(draftKey) || '';
    } catch {
      return '';
    }
  });
  const [photos, setPhotos] = useState<File[]>([]);
  const photosChanged = useRef(false);
  const photoWrite = useRef(Promise.resolve());
  const [state, setState] = useState<State | null>(null);
  const [tab, setTab] = useState<'comments' | 'images'>('comments');
  const [commentId, setCommentId] = useState<string | null>(null);
  const commentHeading = useRef<HTMLHeadingElement>(null);
  const commentField = useRef<HTMLTextAreaElement>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const [stateVersion, setStateVersion] = useState(0);
  const [feedVersion, setFeedVersion] = useState(0);
  const [stateError, setStateError] = useState('');
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [draftRestored, setDraftRestored] = useState(!!draft);
  const [busy, setBusy] = useState(false);
  const signedIn = !!account.user;

  useEffect(() => {
    if (!signedIn) setNotice(null);
  }, [signedIn]);

  useEffect(() => {
    let active = true;
    void readPhotoDraft(photoKey)
      .then((files) => {
        if (active && !photosChanged.current) setPhotos(files);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [photoKey]);

  useEffect(() => {
    if (commentId) commentHeading.current?.focus();
  }, [commentId]);

  useEffect(() => {
    const controller = new AbortController();
    setStateError('');
    request<State>(`${path}/state`, { signal: controller.signal })
      .then((next) => {
        if (!controller.signal.aborted) setState(next);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setStateError(error.message);
      });
    return () => controller.abort();
  }, [path, signedIn, favoriteEpoch, stateVersion]);

  function saveDraft(value: string) {
    setDraftRestored(false);
    setDraft(value);
    try {
      if (value) sessionStorage.setItem(draftKey, value);
      else sessionStorage.removeItem(draftKey);
    } catch {
      /* Current draft remains in memory. */
    }
  }

  function savePhotos(files: File[]) {
    photosChanged.current = true;
    setPhotos(files);
    const pending = photoWrite.current.catch(() => {}).then(() => writePhotoDraft(photoKey, files));
    photoWrite.current = pending;
    void pending.catch(() => {});
  }

  async function interact(action: () => Promise<void>) {
    setNotice(null);
    if (!account.writes) {
      setNotice({ text: '互动暂未开放。', error: true });
      return;
    }
    setBusy(true);
    try {
      await action();
    } catch (error) {
      setNotice({ text: (error as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  }

  function toggle(kind: 'likes' | 'favorites', selected: boolean) {
    if (!signedIn) {
      onLogin();
      return;
    }
    void interact(async () => {
      await change(`${path}/${kind}`, selected ? 'DELETE' : 'PUT');
      if (kind === 'favorites') onFavorite();
      else setStateVersion((n) => n + 1);
    });
  }

  async function sendComment(event: FormEvent) {
    event.preventDefault();
    if (busy || !draft.trim()) return;
    if (!signedIn) {
      setBusy(true);
      try {
        if (photos.length) await photoWrite.current;
        onLogin(true);
      } catch {
        setNotice({
          text: '当前浏览器无法在登录跳转时保存照片。请先登录，再添加照片。',
          error: true,
        });
      } finally {
        setBusy(false);
      }
      return;
    }
    await interact(async () => {
      const body = draft.trim();
      if (photos.length) {
        const form = new FormData();
        form.set('body', body);
        for (const photo of photos) form.append('photos', photo);
        await request(`${path}/comments`, { method: 'POST', body: form });
      } else {
        await change(`${path}/comments`, 'POST', { body });
      }
      saveDraft('');
      savePhotos([]);
      setFeedVersion((n) => n + 1);
      setNotice({ text: '评论已发表。' });
      if (mobile) {
        commentField.current?.blur();
        onWritingChange(false);
      }
    });
  }

  function showTab(next: 'comments' | 'images', original: string | null = null) {
    setTab(next);
    setCommentId(original);
    setNotice(null);
  }

  return (
    <section className="stall-community" aria-label="窗口评论与图片">
      <div className="community-toolbar" hidden={writing}>
        <div className="community-buttons community-media-nav" role="group" aria-label="互动内容">
          <button aria-pressed={tab === 'comments'} onClick={() => showTab('comments')}>
            评论
          </button>
          <button aria-pressed={tab === 'images'} onClick={() => showTab('images')}>
            用户图片
          </button>
        </div>
        <div className="community-buttons community-reactions">
          <button
            aria-pressed={signedIn && (state?.liked ?? false)}
            disabled={busy || (!state && signedIn)}
            onClick={() => toggle('likes', state?.liked ?? false)}
          >
            <UiIcon name="heart" size={16} />
            {signedIn && state?.liked ? '已点赞' : '点赞'}
            {state && <span>{state.likes}</span>}
          </button>
          <button
            aria-pressed={signedIn && (state?.saved ?? false)}
            disabled={busy || (!state && signedIn)}
            onClick={() => toggle('favorites', state?.saved ?? false)}
          >
            <UiIcon name="bookmark" size={16} />
            {signedIn && state?.saved ? '已收藏' : '收藏'}
          </button>
        </div>
      </div>
      {stateError && !writing && (
        <p className="community-error" role="alert">
          {stateError} <button onClick={() => setStateVersion((n) => n + 1)}>重试</button>
        </p>
      )}
      {tab === 'comments' && !commentId && (
        <form
          className={`comment-composer${mobile && !writing ? ' is-quick' : ''}`}
          onSubmit={sendComment}
        >
          {!mobile && <label htmlFor="window-comment">写评论</label>}
          <textarea
            ref={commentField}
            id="window-comment"
            aria-label={mobile ? '写评论' : undefined}
            aria-describedby={mobile && !writing ? undefined : 'comment-guide'}
            placeholder={mobile && !writing ? '写评论…' : '这次用餐有什么值得分享？'}
            rows={mobile && !writing ? 1 : 2}
            maxLength={2000}
            value={draft}
            disabled={busy}
            required
            onChange={(event) => saveDraft(event.target.value)}
          />
          {mobile && !writing && (
            <button
              className="comment-expand-editor"
              type="button"
              aria-label="展开写评论"
              disabled={busy}
              onClick={() => {
                onWritingChange(true);
                commentField.current?.focus({ preventScroll: true });
              }}
            >
              <UiIcon name="expand" size={18} />
            </button>
          )}
          <div className="composer-footer">
            {(!mobile || writing) && (
              <p id="comment-guide">
                {signedIn
                  ? draftRestored
                    ? '已恢复草稿，确认后可发表。'
                    : '发表后，评论和照片会公开展示。'
                  : '可先写草稿，登录后继续。'}
              </p>
            )}
            {(!mobile || writing || draft.trim()) && (
              <button className="community-primary" disabled={busy || !draft.trim()}>
                {mobile && !writing
                  ? signedIn
                    ? '发表'
                    : '登录发表'
                  : signedIn
                    ? '发表评论'
                    : '登录后发表'}
              </button>
            )}
          </div>
          <CommentPhotos mobile={mobile} files={photos} disabled={busy} onChange={savePhotos} />
        </form>
      )}
      {notice && (
        <p
          className={notice.error ? 'community-error' : 'community-notice'}
          role={notice.error ? 'alert' : 'status'}
        >
          {notice.text}
        </p>
      )}
      <div
        className="community-feed-pane"
        hidden={writing}
        onTouchStart={(event) => {
          const touch = event.touches[0];
          swipe.current =
            mobile && !expanded && event.touches.length === 1
              ? { x: touch.clientX, y: touch.clientY }
              : null;
        }}
        onTouchCancel={() => {
          swipe.current = null;
        }}
        onTouchEnd={(event) => {
          const start = swipe.current;
          const touch = event.changedTouches[0];
          swipe.current = null;
          if (!start || !touch) return;
          const dy = start.y - touch.clientY;
          if (dy > 36 && dy > Math.abs(start.x - touch.clientX)) expandDetail();
        }}
      >
        {commentId && (
          <div className="community-feed-title">
            <h3 className="community-feed-heading" ref={commentHeading} tabIndex={-1}>
              原评论
            </h3>
            <button onClick={() => showTab('comments')}>查看全部评论</button>
          </div>
        )}
        <ContentList
          key={`${tab}:${commentId ?? ''}:${signedIn}:${feedVersion}:${contentEpoch}`}
          path={`${path}/${tab}${commentId ? `/${encodeURIComponent(commentId)}` : ''}`}
          kind={tab}
          single={!!commentId}
          label={tab === 'comments' ? (commentId ? '原评论' : '公开评论') : '公开用户图片'}
          empty={tab === 'comments' ? '暂无公开评论。' : '暂无评论配图。'}
          actions={(item) =>
            tab === 'images' && item.commentId ? (
              <button onClick={() => showTab('comments', item.commentId)}>查看原评论</button>
            ) : item.own ? (
              <ContentActions
                item={item}
                account={account}
                refresh={() => setFeedVersion((n) => n + 1)}
              />
            ) : null
          }
        />
      </div>
    </section>
  );
}
