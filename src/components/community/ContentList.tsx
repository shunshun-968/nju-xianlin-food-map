import { useEffect, useState, type ReactNode } from 'react';
import {
  imageUrl,
  request,
  type Content,
  type ContentKind,
  type Page,
} from '../../services/community';

export const statusLabels: Record<string, string> = {
  pending: '待审核',
  approved: '已公开',
  rejected: '未通过',
  open: '待处理',
  resolved: '已处理',
  dismissed: '不予处理',
};

export function ContentList({
  path,
  kind,
  refresh,
  empty,
  actions,
}: {
  path: string;
  kind: ContentKind;
  refresh: number;
  empty: string;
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
    request<Page<Content>>(`${path}${query}`, { signal: controller.signal })
      .then((data) =>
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
  }, [path, refresh, retry, cursor]);

  return (
    <div aria-busy={loading} className="community-feed">
      {result?.items.map((item) => (
        <article key={item.id} className="community-item">
          {item.nickname && <strong>{item.nickname}</strong>}
          {item.status && <small>{statusLabels[item.status] ?? item.status}</small>}
          {item.stallId && <small>{item.stallId}</small>}
          {item.body && <p>{item.body}</p>}
          {kind === 'images' && (
            <a href={imageUrl(item.id)} target="_blank" rel="noreferrer">
              <img loading="lazy" src={imageUrl(item.id)} alt="窗口用户图片" />
            </a>
          )}
          {item.imageId && (
            <a href={imageUrl(item.imageId)} target="_blank" rel="noreferrer">
              查看被举报图片
            </a>
          )}
          {item.commentId && <small>被举报评论编号 {item.commentId}</small>}
          {item.reportedBody && <blockquote>{item.reportedBody}</blockquote>}
          {actions?.(item)}
        </article>
      ))}
      {loading && <p role="status">加载中…</p>}
      {!loading && failure && (
        <p role="alert">
          {failure} <button onClick={() => retryNow((n) => n + 1)}>重试</button>
        </p>
      )}
      {!loading && !failure && !result?.items.length && <p>{empty}</p>}
      {!loading && !failure && result?.next && (
        <button onClick={() => setCursor(result.next)}>加载更多</button>
      )}
    </div>
  );
}
