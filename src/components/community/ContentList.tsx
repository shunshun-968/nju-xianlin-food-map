import { useEffect, useState, type ReactNode } from 'react';
import {
  imageUrl,
  request,
  type Content,
  type ContentKind,
  type Page,
} from '../../services/community';

const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: 'short',
  day: 'numeric',
});

export function ContentList({
  path,
  kind,
  empty,
  label,
  stallName,
  single = false,
  actions,
}: {
  path: string;
  kind: ContentKind;
  empty: string;
  label?: string;
  stallName?: (id: string) => string | undefined;
  single?: boolean;
  actions?: (item: Content) => ReactNode;
}) {
  const [result, setResult] = useState<Page<Content> | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState('');
  const [retry, retryNow] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const query = cursor ? `?${new URLSearchParams({ before: cursor })}` : '';
    setLoading(true);
    setFailure('');
    const options = { signal: controller.signal };
    const load = single
      ? request<Content>(path, options).then((item) => ({ items: [item], next: null }))
      : request<Page<Content>>(`${path}${query}`, options);
    load
      .then(
        (data) =>
          !controller.signal.aborted &&
          setResult((prior) =>
            cursor && prior ? { items: [...prior.items, ...data.items], next: data.next } : data,
          ),
      )
      .catch((error) => {
        if (!controller.signal.aborted) setFailure(error.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [path, retry, cursor, single]);

  return (
    <div
      aria-busy={loading}
      className={`community-feed community-feed-${kind}`}
      role={label ? 'group' : undefined}
      aria-label={label}
    >
      {result?.items.map((item) => (
        <article key={item.id} className="community-item">
          <header className="community-item-header">
            {item.nickname && <strong>{item.nickname}</strong>}
            {item.stallId && <strong>{stallName?.(item.stallId) || item.stallId}</strong>}
            {item.status && item.status !== 'approved' && (
              <span className="community-badge">未公开</span>
            )}
            {item.createdAt && (
              <time dateTime={item.createdAt}>{dateFormat.format(new Date(item.createdAt))}</time>
            )}
          </header>
          {item.body && <p className="community-item-body">{item.body}</p>}
          {kind === 'images' && (
            <a href={imageUrl(item.id)} target="_blank" rel="noreferrer">
              <img loading="lazy" src={imageUrl(item.id)} alt="窗口用户图片" />
            </a>
          )}
          {!!item.images?.length && (
            <div className="comment-images">
              {item.images.map((photo, index) => (
                <a key={photo.id} href={imageUrl(photo.id)} target="_blank" rel="noreferrer">
                  <img
                    loading="lazy"
                    src={imageUrl(photo.id)}
                    alt={`评论配图 ${index + 1}`}
                    width={photo.width}
                    height={photo.height}
                  />
                </a>
              ))}
            </div>
          )}
          {actions?.(item)}
        </article>
      ))}
      {loading && <p role="status">加载中…</p>}
      {!loading && failure && (
        <p className="community-error" role="alert">
          {failure} <button onClick={() => retryNow((n) => n + 1)}>重试</button>
        </p>
      )}
      {!loading && !failure && !result?.items.length && <p className="community-empty">{empty}</p>}
      {!loading && !failure && result?.next && (
        <button onClick={() => setCursor(result.next)}>加载更多</button>
      )}
    </div>
  );
}
