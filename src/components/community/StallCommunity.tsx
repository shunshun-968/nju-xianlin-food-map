import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { change, request, type Account, type Content } from '../../services/community';
import { UiIcon } from '../UiIcon';
import { CommentPhotos } from './CommentPhotos';
import { ContentList } from './ContentList';
import { readPhotoDraft, savePhotoDraft } from './photo-draft';
import { readTextDraft, saveTextDraft } from './text-draft';
import { UserAvatar } from './UserAvatar';
import { ModerationActions } from './ModerationActions';

const api = '/api/community';
type State = { likes: number; liked: boolean; saved: boolean; comments?: number };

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
  const editKey = `foodmap:comment-edit:${item.id}`;
  if (!account.user || !account.writes) return null;

  function open(next: 'edit' | 'delete') {
    setFailure('');
    setValue(readTextDraft(editKey) ?? item.body ?? '');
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
      saveTextDraft(editKey, null);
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
      {item.status !== 'rejected' && (
        <button type="button" disabled={busy} onClick={() => open('edit')}>
          编辑
        </button>
      )}
      <button type="button" className="is-danger" disabled={busy} onClick={() => open('delete')}>
        删除
      </button>
      {mode && (
        <form className="community-action-form" onSubmit={submit}>
          {mode === 'delete' ? (
            <p>删除此评论及其配图与回复？</p>
          ) : (
            <label>
              修改评论
              <textarea
                required
                disabled={busy}
                value={value}
                maxLength={2000}
                onChange={(event) => {
                  setValue(event.target.value);
                  saveTextDraft(editKey, event.target.value);
                }}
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
              if (mode === 'edit') saveTextDraft(editKey, null);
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
  writing,
  composerHost,
  onWritingChange,
  onLogin,
  onFavorite,
  favoriteEpoch,
  contentEpoch,
  focusComment,
  onFocusConsumed,
  onAdminManageComment,
}: {
  stallId: string;
  account: Account;
  mobile: boolean;
  writing: boolean;
  composerHost: HTMLElement | null;
  onWritingChange: (writing: boolean) => void;
  onLogin: () => void;
  onFavorite: () => void;
  favoriteEpoch: number;
  contentEpoch: number;
  focusComment?: { id: string; nonce: number; single?: boolean } | null;
  onFocusConsumed?: () => void;
  onAdminManageComment?: (stallId: string, commentId: string) => void;
}) {
  const path = `${api}/stalls/${encodeURIComponent(stallId)}`;
  const draftKey = `foodmap:comment:${stallId}`;
  const photoKey = `${draftKey}:photos`;
  const [draft, setDraft] = useState(() => readTextDraft(draftKey) ?? '');
  const [photos, setPhotos] = useState<File[]>([]);
  const photosChanged = useRef(false);
  const [state, setState] = useState<State | null>(null);
  const [commentCount, setCommentCount] = useState<number | null>(null);
  const [tab, setTab] = useState<'comments' | 'images'>('comments');
  const [commentId, setCommentId] = useState<string | null>(null);
  const [showPhotoTray, setShowPhotoTray] = useState(false);
  const commentHeading = useRef<HTMLHeadingElement>(null);
  const commentInput = useRef<HTMLInputElement>(null);
  const photoTrayRef = useRef<HTMLDivElement>(null);
  const photoToggleRef = useRef<HTMLButtonElement>(null);
  const [stateVersion, setStateVersion] = useState(0);
  const [feedVersion, setFeedVersion] = useState(0);
  const [stateError, setStateError] = useState('');
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const signedIn = !!account.user;

  useEffect(() => {
    if (focusComment) {
      setTab('comments');
      setCommentId(focusComment.single ? focusComment.id : null);
    }
  }, [focusComment]);

  useEffect(() => {
    if (!signedIn) setNotice(null);
  }, [signedIn]);

  useEffect(() => {
    if (!notice || notice.error) return;
    const timer = window.setTimeout(() => setNotice(null), 2500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    let active = true;
    void readPhotoDraft(photoKey)
      .then((files) => {
        if (active && !photosChanged.current) {
          setPhotos(files);
        }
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
    if (!showPhotoTray) return;
    const isInsideTray = (target: EventTarget | null) =>
      target instanceof Node && !!photoTrayRef.current?.contains(target);
    const isInsideToggle = (target: EventTarget | null) =>
      target instanceof Node && !!photoToggleRef.current?.contains(target);

    const onPointerDown = (event: PointerEvent) => {
      if (isInsideTray(event.target) || isInsideToggle(event.target)) return;
      setShowPhotoTray(false);
    };
    const onScrollOrWheel = (event: Event) => {
      if (isInsideTray(event.target)) return;
      setShowPhotoTray(false);
    };
    const onTouchMove = (event: TouchEvent) => {
      if (isInsideTray(event.target)) return;
      setShowPhotoTray(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.repeat && !event.defaultPrevented) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setShowPhotoTray(false);
      }
    };

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('scroll', onScrollOrWheel, true);
    window.addEventListener('wheel', onScrollOrWheel, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('scroll', onScrollOrWheel, true);
      window.removeEventListener('wheel', onScrollOrWheel);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [showPhotoTray]);

  useEffect(() => {
    const controller = new AbortController();
    setStateError('');
    request<State>(`${path}/state`, { signal: controller.signal })
      .then((next) => {
        if (!controller.signal.aborted) {
          setState(next);
          if (typeof next.comments === 'number') setCommentCount(next.comments);
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setStateError(error.message);
      });
    return () => controller.abort();
  }, [path, signedIn, favoriteEpoch, stateVersion]);

  function saveDraft(value: string) {
    setDraft(value);
    saveTextDraft(draftKey, value || null);
  }

  function savePhotos(files: File[]) {
    photosChanged.current = true;
    setPhotos(files);
    savePhotoDraft(photoKey, files);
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
      onLogin();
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
      setShowPhotoTray(false);
      setFeedVersion((n) => n + 1);
      setStateVersion((n) => n + 1);
      setNotice({ text: '评论已发表。' });
      if (mobile) {
        commentInput.current?.blur();
        onWritingChange(false);
      }
    });
  }

  const submitReply = useCallback(
    async (parentId: string, body: string) => {
      if (!account.writes) throw new Error('互动暂未开放。');
      await change(`${path}/comments`, 'POST', { body, parentId });
      setFeedVersion((n) => n + 1);
      setStateVersion((n) => n + 1);
    },
    [path, account.writes],
  );

  function showTab(next: 'comments' | 'images', original: string | null = null) {
    setTab(next);
    setCommentId(original);
    setNotice(null);
  }

  function focusComposer() {
    setTab('comments');
    setCommentId(null);
    requestAnimationFrame(() => commentInput.current?.focus({ preventScroll: true }));
  }

  const displayedComments = commentCount ?? state?.comments ?? 0;
  const hasInput = draft.trim().length > 0 || photos.length > 0;

  return (
    <section className="stall-community xhs-community" aria-label="窗口评论与图片">
      <div className="xhs-community-top" hidden={writing}>
        <div className="xhs-pill-tabs" role="group" aria-label="互动内容">
          <button aria-pressed={tab === 'comments'} onClick={() => showTab('comments')}>
            评论{displayedComments > 0 ? ` ${displayedComments}` : ''}
          </button>
          <button aria-pressed={tab === 'images'} onClick={() => showTab('images')}>
            用户图片
          </button>
        </div>
      </div>

      {stateError && !writing && (
        <p className="community-error" role="alert">
          {stateError} <button onClick={() => setStateVersion((n) => n + 1)}>重试</button>
        </p>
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
        className="community-feed-pane xhs-feed-pane"
        hidden={writing}
      >
        {commentId && (
          <div className="community-feed-title">
            <h3 className="community-feed-heading" ref={commentHeading} tabIndex={-1}>
              讨论详情
            </h3>
            <button onClick={() => showTab('comments')}>查看全部评论</button>
          </div>
        )}
        <ContentList
          key={`${tab}:${commentId ?? ''}:${account.user?.draftScope ?? ''}:${feedVersion}:${contentEpoch}`}
          path={`${path}/${tab}${commentId ? `/${encodeURIComponent(commentId)}` : ''}`}
          kind={tab}
          single={!!commentId}
          account={account}
          onLogin={onLogin}
          onSubmitReply={tab === 'comments' ? submitReply : undefined}
          onTotalCount={tab === 'comments' ? setCommentCount : undefined}
          focusComment={tab === 'comments' ? focusComment : null}
          onFocusConsumed={onFocusConsumed}
          onEmptyAction={tab === 'comments' && !commentId ? focusComposer : undefined}
          emptyActionLabel="抢首评"
          label={tab === 'comments' ? (commentId ? '讨论详情' : '公开评论') : '公开用户图片'}
          empty={tab === 'comments' ? '还没有评论哦' : '暂无评论配图。'}
          onAdminDelete={
            tab === 'comments' && account.user?.role === 'admin' && onAdminManageComment
              ? (item) => onAdminManageComment(stallId, item.id)
              : undefined
          }
          actions={(item) =>
            tab === 'images' && item.commentId ? (
              <button
                type="button"
                className="xhs-text-btn"
                onClick={() => showTab('comments', item.commentId)}
              >
                查看原评论
              </button>
            ) : item.own ? (
              <ContentActions
                item={item}
                account={account}
                refresh={() => {
                  setFeedVersion((n) => n + 1);
                  setStateVersion((n) => n + 1);
                }}
              />
            ) : tab === 'comments' && account.user?.role === 'admin' && account.writes ? (
              <ModerationActions id={item.id} onChanged={(message) => {
                setNotice({ error: false, text: message });
                if (commentId) showTab('comments');
                setFeedVersion((n) => n + 1);
                setStateVersion((n) => n + 1);
              }} />
            ) : null
          }
        />
      </div>

      {(mobile || !commentId) && (
        <CommentComposerPortal host={composerHost}>
        <form className="xhs-bottom-composer" onSubmit={sendComment}>
          {(showPhotoTray || photos.length > 0) && (
            <div className="xhs-photo-tray" ref={photoTrayRef}>
              {showPhotoTray && (
                <div className="xhs-photo-tray-head">
                  <span className="xhs-photo-tray-title">添加照片</span>
                  <button
                    type="button"
                    className="xhs-photo-tray-close"
                    aria-label="关闭选图面板"
                    onClick={() => setShowPhotoTray(false)}
                  >
                    <UiIcon name="close" size={13} />
                  </button>
                </div>
              )}
              <CommentPhotos
                mobile={mobile}
                files={photos}
                disabled={busy}
                pickerOpen={showPhotoTray}
                onChange={savePhotos}
              />
            </div>
          )}
          <div className="xhs-bottom-bar">
            <div className="xhs-input-pill">
              {signedIn ? (
                <UserAvatar
                  avatarColor={account.user?.avatarColor}
                  avatarId={account.user?.avatarId}
                  size={mobile ? 18 : 22}
                />
              ) : (
                <span className="xhs-guest-icon" aria-hidden="true">
                  <UiIcon name="user" size={mobile ? 12 : 14} />
                </span>
              )}
              <input
                ref={commentInput}
                id="window-comment"
                type="text"
                aria-label="写评论"
                placeholder={signedIn ? '说点什么…' : '登录后评论…'}
                maxLength={2000}
                value={draft}
                disabled={busy}
                onChange={(event) => saveDraft(event.target.value)}
              />
              <button
                ref={photoToggleRef}
                type="button"
                className={`xhs-photo-toggle${showPhotoTray || photos.length > 0 ? ' is-active' : ''}`}
                aria-label="添加评论配图"
                aria-pressed={showPhotoTray}
                disabled={busy}
                onClick={() => setShowPhotoTray((open) => !open)}
              >
                <UiIcon name="image" size={16} />
                {photos.length > 0 && <span className="xhs-photo-dot">{photos.length}</span>}
              </button>
            </div>
            {hasInput ? (
              <button
                type="submit"
                className="xhs-send-pill"
                disabled={busy || !draft.trim()}
              >
                {busy ? '发送中' : signedIn ? '发送' : '登录后发送'}
              </button>
            ) : (
              <div className="xhs-bottom-actions">
                <button
                  type="button"
                  className={`xhs-bar-action${signedIn && state?.liked ? ' is-liked' : ''}`}
                  aria-pressed={signedIn && (state?.liked ?? false)}
                  aria-label={signedIn && state?.liked ? '取消点赞窗口' : '点赞窗口'}
                  disabled={busy || (!state && signedIn)}
                  onClick={() => toggle('likes', state?.liked ?? false)}
                >
                  <UiIcon name="heart" size={18} />
                  <span>{state?.likes ?? 0}</span>
                </button>
                <button
                  type="button"
                  className={`xhs-bar-action${signedIn && state?.saved ? ' is-saved' : ''}`}
                  aria-pressed={signedIn && (state?.saved ?? false)}
                  aria-label={signedIn && state?.saved ? '取消收藏窗口' : '收藏窗口'}
                  disabled={busy || (!state && signedIn)}
                  onClick={() => toggle('favorites', state?.saved ?? false)}
                >
                  <UiIcon name="star" size={18} />
                  <span>{signedIn && state?.saved ? '已藏' : '收藏'}</span>
                </button>
                <button
                  type="button"
                  className="xhs-bar-action"
                  aria-label="聚焦评论框"
                  onClick={focusComposer}
                >
                  <UiIcon name="message" size={18} />
                  <span>{displayedComments}</span>
                </button>
              </div>
            )}
          </div>
        </form>
        </CommentComposerPortal>
      )}
    </section>
  );
}

function CommentComposerPortal({ host, children }: { host: HTMLElement | null; children: ReactNode }) {
  return host ? createPortal(children, host) : children;
}
