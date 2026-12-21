import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  change,
  imageUrl,
  request,
  type Account,
  type Content,
  type ContentKind,
  type Page,
} from '../../services/community';
import { UiIcon } from '../UiIcon';
import { openImageLightbox } from './ImageLightbox';
import { UserAvatar } from './UserAvatar';
import { readTextDraft, saveTextDraft } from './text-draft';

const api = '/api/community';

export function formatShortDate(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return sameYear ? `${mm}-${dd}` : `${date.getFullYear()}-${mm}-${dd}`;
}

export function CommentLikeButton({
  item,
  account,
  onLogin,
  onChanged,
}: {
  item: Content;
  account?: Account;
  onLogin?: () => void;
  onChanged?: (id: string, liked: boolean, likes: number) => void;
}) {
  const [liked, setLiked] = useState(!!item.liked);
  const [likes, setLikes] = useState(item.likes ?? 0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setLiked(!!item.liked);
    setLikes(item.likes ?? 0);
  }, [item.id, item.liked, item.likes]);

  async function toggle() {
    if (busy) return;
    if (!account?.user) {
      onLogin?.();
      return;
    }
    if (!account.writes) return;
    const nextLiked = !liked;
    const nextLikes = Math.max(0, likes + (nextLiked ? 1 : -1));
    setLiked(nextLiked);
    setLikes(nextLikes);
    setBusy(true);
    try {
      const res = await change<{ liked: boolean; likes: number }>(
        `${api}/comments/${encodeURIComponent(item.id)}/likes`,
        nextLiked ? 'PUT' : 'DELETE',
      );
      setLiked(res.liked);
      setLikes(res.likes);
      onChanged?.(item.id, res.liked, res.likes);
    } catch {
      setLiked(liked);
      setLikes(likes);
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      className={`xhs-icon-btn xhs-like-btn${liked ? ' is-liked' : ''}`}
      aria-pressed={liked}
      aria-label={liked ? '取消点赞评论' : '点赞评论'}
      disabled={busy}
      onClick={() => void toggle()}
    >
      <UiIcon name="heart" size={14} />
      <span>{likes > 0 ? likes : '赞'}</span>
    </button>
  );
}

function InlineReplyBox({
  target,
  draftScope,
  onSubmit,
  onCancel,
}: {
  target: Content;
  draftScope: string;
  onSubmit: (parentId: string, body: string) => Promise<void>;
  onCancel: () => void;
}) {
  const draftKey = `foodmap:reply:${draftScope}:${target.id}`;
  const [text, setText] = useState(() => readTextDraft(draftKey) ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError('');
    try {
      await onSubmit(target.id, trimmed);
      closeReply();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function closeReply() {
    saveTextDraft(draftKey, null);
    onCancel();
  }

  return (
    <form className="xhs-reply-form" onSubmit={handleSubmit}>
      <input
        type="text"
        value={text}
        maxLength={2000}
        disabled={busy}
        autoFocus
        placeholder={`回复 @${target.nickname || '食光用户'}…`}
        onChange={(e) => {
          setText(e.target.value);
          saveTextDraft(draftKey, e.target.value);
        }}
      />
      <div className="xhs-reply-form-actions">
        <button type="button" className="xhs-text-btn" disabled={busy} onClick={closeReply}>
          取消
        </button>
        <button
          type="submit"
          className="xhs-send-pill"
          disabled={busy || !text.trim()}
        >
          {busy ? '发送中' : '发送'}
        </button>
      </div>
      {error && (
        <p className="community-error xhs-reply-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

function ThreadCommentRow({
  item,
  isReply,
  highlighted = false,
  account,
  onLogin,
  activeReplyId,
  onStartReply,
  onCancelReply,
  onSubmitReply,
  onAdminDelete,
  actions,
}: {
  item: Content;
  isReply: boolean;
  highlighted?: boolean;
  account?: Account;
  onLogin?: () => void;
  activeReplyId: string | null;
  onStartReply?: (target: Content) => void;
  onCancelReply: () => void;
  onSubmitReply?: (parentId: string, body: string) => Promise<void>;
  onAdminDelete?: (item: Content) => void;
  actions?: (item: Content) => ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const actionNode = actions?.(item);
  const showReplyTo = isReply && item.replyToNickname && item.parentId !== item.rootId;

  return (
    <div
      data-comment-id={item.id}
      className={`xhs-comment-row${isReply ? ' is-reply' : ''}${highlighted ? ' is-highlighted' : ''}`}
    >
      <UserAvatar
        avatarColor={item.avatarColor}
        avatarId={item.avatarId}
        size={isReply ? 26 : 36}
        className="xhs-comment-avatar"
      />
      <div className="xhs-comment-main">
        <div className="xhs-comment-head">
          <span className="xhs-comment-author">{item.nickname || '食光用户'}</span>
          {item.authorAccount && (
            <span className="xhs-student-id" title="学号 / 账号">
              学号 {item.authorAccount}
            </span>
          )}
          {item.own && <span className="xhs-self-tag">我</span>}
          {item.status && item.status !== 'approved' && (
            <span className="community-badge">未公开</span>
          )}
          {actionNode && (
            <button
              type="button"
              className="xhs-more-btn"
              aria-label="更多操作"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
            >
              ⋯
            </button>
          )}
        </div>
        {item.body && (
          <p className="xhs-comment-body">
            {showReplyTo && (
              <span className="xhs-reply-prefix">
                回复 <span>@{item.replyToNickname}</span>：
              </span>
            )}
            {item.body}
          </p>
        )}
        {!!item.images?.length && (
          <div className="comment-images xhs-comment-images">
            {item.images.map((photo, index) => (
              <button
                key={photo.id}
                type="button"
                className="xhs-img-btn"
                aria-label={`查看评论配图 ${index + 1}`}
                onClick={(event) =>
                  openImageLightbox(
                    item.images!.map((p, i) => ({
                      src: imageUrl(p.id),
                      alt: `评论配图 ${i + 1}`,
                    })),
                    index,
                    event.currentTarget,
                  )
                }
              >
                <img
                  loading="lazy"
                  decoding="async"
                  src={imageUrl(photo.id)}
                  alt={`评论配图 ${index + 1}`}
                  width={photo.width}
                  height={photo.height}
                />
              </button>
            ))}
          </div>
        )}
        <div className="xhs-comment-meta">
          {item.createdAt && (
            <time dateTime={item.createdAt}>{formatShortDate(item.createdAt)}</time>
          )}
          <div className="xhs-comment-ops">
            <CommentLikeButton item={item} account={account} onLogin={onLogin} />
            {onStartReply && (
              <button
                type="button"
                className="xhs-icon-btn"
                onClick={() => {
                  if (!account?.user) {
                    onLogin?.();
                    return;
                  }
                  onStartReply(item);
                }}
              >
                <UiIcon name="message" size={14} />
                <span>{!isReply && (item.replyCount ?? 0) > 0 ? item.replyCount : '回复'}</span>
              </button>
            )}
            {onAdminDelete && (
              <button
                type="button"
                className="xhs-icon-btn xhs-admin-jump-delete"
                aria-label="前往评论管理删除此评论"
                onClick={() => onAdminDelete(item)}
              >
                <span>删除</span>
              </button>
            )}
          </div>
        </div>
        {menuOpen && actionNode && <div className="xhs-comment-menu">{actionNode}</div>}
        {activeReplyId === item.id && onSubmitReply && account?.user && (
          <InlineReplyBox
            target={item}
            draftScope={account.user.draftScope}
            onSubmit={onSubmitReply}
            onCancel={onCancelReply}
          />
        )}
      </div>
    </div>
  );
}

function ThreadItem({
  item,
  highlightedId,
  focusCommentId,
  account,
  onLogin,
  activeReplyId,
  onStartReply,
  onCancelReply,
  onSubmitReply,
  onAdminDelete,
  actions,
}: {
  item: Content;
  highlightedId: string | null;
  focusCommentId: string | null;
  account?: Account;
  onLogin?: () => void;
  activeReplyId: string | null;
  onStartReply?: (target: Content) => void;
  onCancelReply: () => void;
  onSubmitReply?: (parentId: string, body: string) => Promise<void>;
  onAdminDelete?: (item: Content) => void;
  actions?: (item: Content) => ReactNode;
}) {
  const replies = item.replies ?? [];
  const hasFocusedReply = replies.some((r) => r.id === focusCommentId || r.id === activeReplyId);
  const [expanded, setExpanded] = useState(hasFocusedReply);
  useEffect(() => {
    if (hasFocusedReply) setExpanded(true);
  }, [hasFocusedReply]);
  const visibleReplies = expanded ? replies : replies.slice(0, 2);
  const hiddenCount = replies.length - visibleReplies.length;

  return (
    <article className="xhs-thread">
      <ThreadCommentRow
        item={item}
        isReply={false}
        highlighted={highlightedId === item.id}
        account={account}
        onLogin={onLogin}
        activeReplyId={activeReplyId}
        onStartReply={onStartReply}
        onCancelReply={onCancelReply}
        onSubmitReply={onSubmitReply}
        onAdminDelete={onAdminDelete}
        actions={actions}
      />
      {replies.length > 0 && (
        <div className="xhs-replies">
          {visibleReplies.map((reply) => (
            <ThreadCommentRow
              key={reply.id}
              item={reply}
              isReply
              highlighted={highlightedId === reply.id}
              account={account}
              onLogin={onLogin}
              activeReplyId={activeReplyId}
              onStartReply={onStartReply}
              onCancelReply={onCancelReply}
              onSubmitReply={onSubmitReply}
              onAdminDelete={onAdminDelete}
              actions={actions}
            />
          ))}
          {hiddenCount > 0 && (
            <button
              type="button"
              className="xhs-expand-replies"
              onClick={() => setExpanded(true)}
            >
              展开其余 {hiddenCount} 条回复 ▾
            </button>
          )}
          {expanded && replies.length > 2 && (
            <button
              type="button"
              className="xhs-expand-replies"
              onClick={() => setExpanded(false)}
            >
              收起回复 ▴
            </button>
          )}
        </div>
      )}
    </article>
  );
}

export function ContentList({
  path,
  kind,
  empty,
  label,
  stallName,
  single = false,
  layout = 'thread',
  account,
  onLogin,
  onSubmitReply,
  onTotalCount,
  onSelectCard,
  focusComment,
  onFocusConsumed,
  onEmptyAction,
  emptyActionLabel,
  onAdminDelete,
  actions,
}: {
  path: string;
  kind: ContentKind;
  empty: string;
  label?: string;
  stallName?: (id: string) => string | undefined;
  single?: boolean;
  layout?: 'thread' | 'cards' | 'inbox';
  account?: Account;
  onLogin?: () => void;
  onSubmitReply?: (parentId: string, body: string) => Promise<void>;
  onTotalCount?: (count: number) => void;
  onSelectCard?: (item: Content) => void;
  focusComment?: { id: string; nonce: number } | null;
  onFocusConsumed?: () => void;
  onEmptyAction?: () => void;
  emptyActionLabel?: string;
  onAdminDelete?: (item: Content) => void;
  actions?: (item: Content) => ReactNode;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const [result, setResult] = useState<Page<Content> | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState('');
  const [retry, retryNow] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const replyTargetKey = `foodmap:reply-target:${account?.user?.draftScope}:${path}`;
  const [activeReplyId, setActiveReplyId] = useState(() => readTextDraft(replyTargetKey));
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const lastScrolledNonce = useRef<number>(0);

  useEffect(() => {
    if (!focusComment || !result || layout !== 'thread' || kind !== 'comments') return;
    if (lastScrolledNonce.current === focusComment.nonce) return;
    const frame = requestAnimationFrame(() => {
      const el = listRef.current?.querySelector(`[data-comment-id="${focusComment.id}"]`);
      if (!el) return;
      lastScrolledNonce.current = focusComment.nonce;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlightedId(focusComment.id);
      onFocusConsumed?.();
    });
    return () => cancelAnimationFrame(frame);
  }, [focusComment, result, layout, kind, onFocusConsumed]);

  useEffect(() => {
    if (!highlightedId) return;
    const timer = window.setTimeout(() => setHighlightedId(null), 3000);
    return () => window.clearTimeout(timer);
  }, [highlightedId]);

  useEffect(() => {
    const controller = new AbortController();
    const query = cursor ? `?${new URLSearchParams({ before: cursor })}` : '';
    setLoading(true);
    setFailure('');
    const options = { signal: controller.signal };
    const load: Promise<Page<Content>> = single
      ? request<Content>(path, options).then((item) => ({ items: [item], next: null }))
      : request<Page<Content>>(`${path}${query}`, options);
    load
      .then((data) => {
        if (controller.signal.aborted) return;
        if (typeof data.totalCount === 'number') onTotalCount?.(data.totalCount);
        setResult((prior) =>
          cursor && prior
            ? {
                items: [...prior.items, ...data.items],
                next: data.next,
                totalCount: data.totalCount ?? prior.totalCount,
              }
            : data,
        );
      })
      .catch((error) => {
        if (!controller.signal.aborted) setFailure(error.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [path, retry, cursor, single, onTotalCount]);

  if (kind === 'comments' && layout === 'cards') {
    return (
      <div
        aria-busy={loading}
        className="xhs-note-grid"
        role={label ? 'group' : undefined}
        aria-label={label}
      >
        {result?.items.map((item) => {
          const cover = item.images?.[0];
          const place = item.stallId ? stallName?.(item.stallId) || item.stallId : '';
          const jump = onSelectCard && item.stallId ? () => onSelectCard(item) : undefined;
          return (
            <article key={item.id} className={`xhs-note-card${jump ? ' is-clickable' : ''}`}>
              <div
                className="xhs-note-hit"
                role={jump ? 'button' : undefined}
                tabIndex={jump ? 0 : undefined}
                onClick={jump}
                onKeyDown={
                  jump
                    ? (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          jump();
                        }
                      }
                    : undefined
                }
              >
                {cover ? (
                  <div className="xhs-note-cover">
                    <img
                      loading="lazy"
                      decoding="async"
                      src={imageUrl(cover.id)}
                      alt={place || '评论配图'}
                      width={cover.width}
                      height={cover.height}
                    />
                    {item.images && item.images.length > 1 && (
                      <span className="xhs-note-photo-count">{item.images.length}图</span>
                    )}
                    {item.status && item.status !== 'approved' && (
                      <span className="xhs-note-privacy">仅自己可见</span>
                    )}
                  </div>
                ) : (
                  <div className="xhs-note-text-cover">
                    <span className="xhs-note-place-chip">{place || '食光评论'}</span>
                    <p className="xhs-note-quote">{item.body}</p>
                    {item.status && item.status !== 'approved' && (
                      <span className="xhs-note-privacy">仅自己可见</span>
                    )}
                  </div>
                )}
                <div className="xhs-note-info">
                  <div className="xhs-note-title">
                    {place && <span className="xhs-note-stall">{place}</span>}
                    {item.replyToNickname && (
                      <span className="xhs-note-reply-tag">回复 @{item.replyToNickname}</span>
                    )}
                  </div>
                  {cover && item.body && <p className="xhs-note-excerpt">{item.body}</p>}
                  <div className="xhs-note-footer">
                    <span className="xhs-note-author">
                      <UserAvatar avatarColor={item.avatarColor} avatarId={item.avatarId} size={18} />
                      <span>{item.nickname || '我'}</span>
                      {item.authorAccount && (
                        <span className="xhs-student-id">学号 {item.authorAccount}</span>
                      )}
                    </span>
                    <span className={`xhs-note-likes${(item.likes ?? 0) > 0 ? ' has-likes' : ''}`}>
                      <UiIcon name="heart" size={13} />
                      <span>{item.likes ?? 0}</span>
                    </span>
                  </div>
                </div>
              </div>
              {actions && <div className="xhs-note-actions">{actions(item)}</div>}
            </article>
          );
        })}
        {loading && (
          <p className="xhs-grid-span" role="status">
            加载中…
          </p>
        )}
        {!loading && failure && (
          <p className="community-error xhs-grid-span" role="alert">
            {failure} <button onClick={() => retryNow((n) => n + 1)}>重试</button>
          </p>
        )}
        {!loading && !failure && !result?.items.length && (
          <p className="community-empty xhs-grid-span">{empty}</p>
        )}
        {!loading && !failure && result?.next && (
          <button className="xhs-load-more xhs-grid-span" onClick={() => setCursor(result.next)}>
            加载更多
          </button>
        )}
      </div>
    );
  }

  if (kind === 'images') {
    const gallery =
      result?.items.map((row, idx) => ({
        src: imageUrl(row.id),
        alt: row.nickname ? `${row.nickname}的窗口图片 ${idx + 1}` : `窗口用户图片 ${idx + 1}`,
      })) ?? [];
    return (
      <div
        aria-busy={loading}
        className="xhs-photo-grid"
        role={label ? 'group' : undefined}
        aria-label={label}
      >
        {result?.items.map((item, idx) => (
          <article key={item.id} className="xhs-photo-card">
            <button
              type="button"
              className="xhs-photo-link xhs-img-btn"
              aria-label="查看大图"
              onClick={(event) => openImageLightbox(gallery, idx, event.currentTarget)}
            >
              <img loading="lazy" decoding="async" src={imageUrl(item.id)} alt="窗口用户图片" />
            </button>
            <div className="xhs-photo-meta">
              <span className="xhs-note-author">
                <UserAvatar avatarColor={item.avatarColor} avatarId={item.avatarId} size={20} />
                <span>{item.nickname || '食光用户'}</span>
              </span>
              {actions?.(item)}
            </div>
          </article>
        ))}
        {loading && (
          <p className="xhs-grid-span" role="status">
            加载中…
          </p>
        )}
        {!loading && failure && (
          <p className="community-error xhs-grid-span" role="alert">
            {failure} <button onClick={() => retryNow((n) => n + 1)}>重试</button>
          </p>
        )}
        {!loading && !failure && !result?.items.length && (
          <p className="community-empty xhs-grid-span">{empty}</p>
        )}
        {!loading && !failure && result?.next && (
          <button className="xhs-load-more xhs-grid-span" onClick={() => setCursor(result.next)}>
            加载更多
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      ref={listRef}
      aria-busy={loading}
      className="xhs-comment-list"
      role={label ? 'group' : undefined}
      aria-label={label}
    >
      {!single && typeof result?.totalCount === 'number' && (
        <div className="xhs-comment-count">共 {result.totalCount} 条评论</div>
      )}
      {result?.items.map((item) => {
        if (layout === 'inbox') {
          const place = item.stallId && stallName?.(item.stallId);
          return (
            <article className="profile-reply xhs-comment-row" key={item.id}>
              <UserAvatar avatarId={item.avatarId} avatarColor={item.avatarColor} size={36} />
              <div className="xhs-comment-main">
                <h3>{item.nickname || '食光用户'}</h3>
                <div className="profile-reply-meta">
                  <span>回复了你{place && ` · ${place}`}</span>
                  {item.createdAt && <time dateTime={item.createdAt}>{formatShortDate(item.createdAt)}</time>}
                </div>
                <p className="xhs-comment-body">{item.body}</p>
                {item.parentExcerpt && <blockquote className="profile-reply-quote">{item.parentExcerpt}</blockquote>}
                <div className="profile-reply-actions">
                  <button type="button" onClick={() => onSelectCard?.(item)}>
                    <UiIcon name="message" size={15} /> 查看回复
                  </button>
                  {account?.writes && <CommentLikeButton item={item} account={account} />}
                </div>
              </div>
            </article>
          );
        }
        return (
          <ThreadItem
            key={item.id}
            item={item}
            highlightedId={highlightedId}
            focusCommentId={focusComment?.id ?? null}
            account={account}
            onLogin={onLogin}
            activeReplyId={activeReplyId}
            onStartReply={onSubmitReply ? (target) => {
              setActiveReplyId(target.id);
              saveTextDraft(replyTargetKey, target.id);
            } : undefined}
            onCancelReply={() => {
              setActiveReplyId(null);
              saveTextDraft(replyTargetKey, null);
            }}
            onSubmitReply={onSubmitReply}
            onAdminDelete={onAdminDelete}
            actions={actions}
          />
        );
      })}
      {loading && <p role="status">加载中…</p>}
      {!loading && failure && (
        <p className="community-error" role="alert">
          {failure} <button onClick={() => retryNow((n) => n + 1)}>重试</button>
        </p>
      )}
      {!loading && !failure && !result?.items.length && (
        onEmptyAction ? (
          <div className="xhs-empty-state">
            <svg
              className="xhs-empty-illustration"
              width="68"
              height="44"
              viewBox="0 0 68 44"
              fill="none"
              aria-hidden="true"
            >
              <circle cx="15" cy="27" r="7" fill="currentColor" opacity="0.16" />
              <circle cx="53" cy="27" r="7" fill="currentColor" opacity="0.16" />
              <path
                d="M11 36h46"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                opacity="0.22"
              />
              <path
                d="M34 6c-8.28 0-15 5.82-15 13 0 3.74 1.83 7.11 4.76 9.48l-.96 4.72 5.05-2.17c1.91.63 3.98.97 6.15.97 8.28 0 15-5.82 15-13S42.28 6 34 6Z"
                fill="var(--paper, #fffefb)"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeOpacity="0.45"
              />
              <circle cx="29.5" cy="19" r="1.5" fill="currentColor" opacity="0.48" />
              <circle cx="38.5" cy="19" r="1.5" fill="currentColor" opacity="0.48" />
            </svg>
            <p className="xhs-empty-text">{empty}</p>
            <button
              type="button"
              className="xhs-empty-cta"
              onClick={onEmptyAction}
            >
              {emptyActionLabel || '抢首评'}
            </button>
          </div>
        ) : (
          <p className="community-empty">{empty}</p>
        )
      )}
      {!loading && !failure && result?.next && (
        <button className="xhs-load-more" onClick={() => setCursor(result.next)}>
          加载更多评论
        </button>
      )}
    </div>
  );
}
