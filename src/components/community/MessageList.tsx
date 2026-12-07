import { useEffect, useRef, useState } from 'react';
import {
  imageUrl,
  request,
  type Account,
  type MessageItem,
  type Page,
} from '../../services/community';
import { UiIcon } from '../UiIcon';
import { CommentLikeButton, formatShortDate } from './ContentList';
import { openImageLightbox } from './ImageLightbox';
import { UserAvatar } from './UserAvatar';

const api = '/api/community';

export function MessageList({
  account,
  stallName,
  onSelect,
  onLoaded,
}: {
  account: Account;
  stallName?: (id: string) => string | undefined;
  onSelect: (item: MessageItem) => void;
  onLoaded?: (unreadCount: number) => void;
}) {
  const [result, setResult] = useState<Page<MessageItem> | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState('');
  const [retry, setRetry] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;

  useEffect(() => {
    const controller = new AbortController();
    const query = cursor ? `?${new URLSearchParams({ before: cursor })}` : '';
    setLoading(true);
    setFailure('');
    request<Page<MessageItem>>(`${api}/mine/messages${query}`, { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        setResult((prior) =>
          cursor && prior
            ? {
                items: [...prior.items, ...data.items],
                next: data.next,
                unreadCount: data.unreadCount,
              }
            : data,
        );
        if (!cursor) onLoadedRef.current?.(data.unreadCount ?? 0);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setFailure(error.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [cursor, retry]);

  return (
    <div
      aria-busy={loading}
      className="xhs-message-list"
      role="group"
      aria-label="收到的消息"
    >
      {result?.items.map((item) => {
        const place = item.stallId ? stallName?.(item.stallId) : undefined;
        if (item.kind === 'moderation') {
          return (
            <article key={item.id} className={`xhs-msg-row${item.unread ? ' is-unread' : ''}`}>
              <div className="xhs-msg-avatar-wrap">
                <UserAvatar size={42} />
                {item.unread && <span className="xhs-msg-unread-dot" aria-label="未读" />}
              </div>
              <div className="xhs-msg-main">
                <h3 className="xhs-msg-author">食光管理</h3>
                <div className="xhs-msg-sub">
                  <span>评论处置提醒</span>
                  {item.createdAt && <time dateTime={item.createdAt}>{formatShortDate(item.createdAt)}</time>}
                  {place && <span>· {place}</span>}
                </div>
                <p className="xhs-msg-body">{item.body}</p>
              </div>
            </article>
          );
        }
        const isLike = item.kind === 'like';
        const thumbId = item.targetImageId || item.images?.[0]?.id || null;
        return (
          <article
            key={item.id}
            className={`xhs-msg-row${item.unread ? ' is-unread' : ''}`}
          >
            <div className="xhs-msg-avatar-wrap">
              <UserAvatar
                avatarId={item.avatarId}
                avatarColor={item.avatarColor}
                size={42}
              />
              {item.unread && <span className="xhs-msg-unread-dot" aria-label="未读" />}
            </div>

            <div className="xhs-msg-main">
              <div className="xhs-msg-head">
                <h3 className="xhs-msg-author">{item.nickname || '食光用户'}</h3>
              </div>
              <div className="xhs-msg-sub">
                <span>{isLike ? '赞了你的评论' : '回复了你的评论'}</span>
                {item.createdAt && (
                  <time dateTime={item.createdAt}>{formatShortDate(item.createdAt)}</time>
                )}
                {place && <span className="xhs-msg-place">· {place}</span>}
              </div>

              {!isLike && item.body && <p className="xhs-msg-body">{item.body}</p>}

              {!isLike && !!item.images?.length && (
                <div className="xhs-msg-reply-photos">
                  {item.images.map((photo, index) => (
                    <button
                      key={photo.id}
                      type="button"
                      className="xhs-msg-reply-photo-btn"
                      aria-label={`查看回复配图 ${index + 1}`}
                      onClick={(event) =>
                        openImageLightbox(
                          item.images!.map((p, i) => ({
                            src: imageUrl(p.id),
                            alt: `回复配图 ${i + 1}`,
                          })),
                          index,
                          event.currentTarget,
                        )
                      }
                    >
                      <img
                        loading="lazy"
                        src={imageUrl(photo.id)}
                        alt={`回复配图 ${index + 1}`}
                        width={photo.width}
                        height={photo.height}
                      />
                    </button>
                  ))}
                </div>
              )}

              {item.targetExcerpt && (
                <blockquote
                  className="xhs-msg-quote"
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelect(item)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelect(item);
                    }
                  }}
                >
                  {item.targetExcerpt}
                </blockquote>
              )}

              {!isLike && (
                <div className="xhs-msg-actions">
                  <button
                    type="button"
                    className="xhs-msg-action-pill"
                    onClick={() => onSelect(item)}
                  >
                    <UiIcon name="message" size={14} /> 查看回复
                  </button>
                  {account.writes && (
                    <CommentLikeButton
                      item={{
                        id: item.commentId,
                        likes: item.likes ?? 0,
                        liked: !!item.liked,
                      }}
                      account={account}
                    />
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              className={`xhs-msg-thumb${thumbId ? '' : ' is-text'}`}
              aria-label={isLike ? '查看被赞的评论' : '查看对应回复'}
              onClick={() => onSelect(item)}
            >
              {thumbId ? (
                <img
                  loading="lazy"
                  src={imageUrl(thumbId)}
                  alt={place || '评论配图'}
                />
              ) : (
                <span>{place || '查看评论'}</span>
              )}
            </button>
          </article>
        );
      })}

      {loading && <p role="status">加载消息中…</p>}
      {!loading && failure && (
        <p className="community-error" role="alert">
          {failure}{' '}
          <button type="button" onClick={() => setRetry((n) => n + 1)}>
            重试
          </button>
        </p>
      )}
      {!loading && !failure && !result?.items.length && (
        <p className="community-empty">暂时还没有收到消息。</p>
      )}
      {!loading && !failure && result?.next && (
        <button
          type="button"
          className="xhs-load-more"
          onClick={() => setCursor(result.next)}
        >
          加载更多消息
        </button>
      )}
    </div>
  );
}
