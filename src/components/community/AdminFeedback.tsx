import { useEffect, useRef, useState } from 'react';
import {
  adminFeedbackAttachment,
  adminFeedbackAttachmentUrl,
  adminFeedbackCsv,
  change,
  request,
  type Page,
} from '../../services/community';
import {
  feedbackCategories,
  feedbackSources,
  type FeedbackCategory,
  type FeedbackSource,
} from './feedback';

const api = '/api/community/admin/feedback';
const statuses = { pending: '待处理', processed: '已处理' } as const;
const noFilters = { category: '', venueId: '', stallId: '', from: '', to: '' };
const previewTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const feedbackTime = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Shanghai',
});
type Status = keyof typeof statuses;
type Attachment = { id: string; name: string; contentType: string; bytes: number };
type FeedbackOptions = {
  venues: { id: string; name: string }[];
  stalls: { id: string; venueId: string; name: string }[];
};
type FeedbackItem = {
  id: string;
  category: FeedbackCategory;
  source?: FeedbackSource | null;
  location: string;
  venueName?: string | null;
  stallName?: string | null;
  body: string;
  createdAt: string;
  attachments: Attachment[];
};

function AttachmentPreview({
  feedbackId,
  attachment,
}: {
  feedbackId: string;
  attachment: Attachment;
}) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const pdf = attachment.contentType === 'application/pdf';
  const supported = !pdf || navigator.pdfViewerEnabled !== false;

  useEffect(() => {
    if (!supported || !previewTypes.has(attachment.contentType)) return;
    const controller = new AbortController();
    let objectUrl = '';
    adminFeedbackAttachment(feedbackId, attachment.id, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob.slice(0, blob.size, attachment.contentType));
        setUrl(objectUrl);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted)
          setError(cause instanceof Error ? cause.message : '无法预览附件，请试试下载。');
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [attachment.contentType, attachment.id, feedbackId, supported]);

  if (!supported) return <p role="status">当前浏览器无法在页内显示 PDF，请下载查看。</p>;
  if (error)
    return (
      <p className="community-error" role="alert">
        {error}
      </p>
    );
  if (!url) return <p role="status">正在加载附件…</p>;
  return pdf ? (
    <iframe className="admin-feedback-preview" title={attachment.name} src={url} />
  ) : (
    <img
      className="admin-feedback-preview"
      alt={attachment.name}
      src={url}
      onError={() => setError('无法显示这张图片，请试试下载。')}
    />
  );
}

export function AdminFeedback({
  writes,
  onBusy,
}: {
  writes: boolean;
  onBusy: (busy: boolean) => void;
}) {
  const [status, setStatus] = useState<Status>('pending');
  const [filters, setFilters] = useState(noFilters);
  const [options, setOptions] = useState<FeedbackOptions | null>(null);
  const [optionsError, setOptionsError] = useState('');
  const [optionsRetry, setOptionsRetry] = useState(0);
  const [rows, setRows] = useState<FeedbackItem[]>([]);
  const [before, setBefore] = useState<string | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [processError, setProcessError] = useState('');
  const [notice, setNotice] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [preview, setPreview] = useState<{ feedbackId: string; attachmentId: string } | null>(null);
  const listRequest = useRef<AbortController | null>(null);
  const exportRequest = useRef<AbortController | null>(null);
  const params = new URLSearchParams({ status });
  for (const [name, value] of Object.entries(filters)) if (value) params.set(name, value);
  const query = params.toString();
  const filterActive = Object.values(filters).some(Boolean);
  const invalidDates = !!filters.from && !!filters.to && filters.from > filters.to;
  const venues = new Map(options?.venues.map(({ id, name }) => [id, name]));
  const stalls = new Map(
    options?.stalls
      .filter(({ venueId }) => !filters.venueId || venueId === filters.venueId)
      .map(({ id, venueId, name }) => [
        id,
        filters.venueId || !venues.has(venueId) ? name : `${venues.get(venueId)} · ${name}`,
      ]),
  );

  useEffect(() => {
    const controller = new AbortController();
    setOptionsError('');
    request<FeedbackOptions>(`${api}/options`, { signal: controller.signal })
      .then((locations) => {
        if (!controller.signal.aborted) setOptions(locations);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted)
          setOptionsError(cause instanceof Error ? cause.message : '加载地点选项失败。');
      });
    return () => controller.abort();
  }, [optionsRetry]);

  useEffect(() => {
    if (invalidDates) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    listRequest.current = controller;
    const params = new URLSearchParams(query);
    if (before) params.set('before', before);
    setLoading(true);
    setLoadError('');
    request<Page<FeedbackItem>>(`${api}?${params}`, { signal: controller.signal })
      .then(({ items, next }) => {
        if (controller.signal.aborted) return;
        setRows((current) => (before ? [...current, ...items] : items));
        setNext(next);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted)
          setLoadError(cause instanceof Error ? cause.message : '加载反馈失败。');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query, before, retry, invalidDates]);

  useEffect(() => () => exportRequest.current?.abort(), []);

  function resetResults() {
    listRequest.current?.abort();
    setRows([]);
    setBefore(null);
    setNext(null);
    setLoading(true);
    setLoadError('');
    setProcessError('');
    setExportError('');
    setNotice('');
    setPreview(null);
  }

  function chooseStatus(nextStatus: Status) {
    if (nextStatus === status) return;
    resetResults();
    setStatus(nextStatus);
  }

  function chooseFilters(nextFilters: typeof noFilters) {
    resetResults();
    setFilters(nextFilters);
  }

  async function exportResults() {
    if (invalidDates || exportRequest.current) return;
    const controller = new AbortController();
    exportRequest.current = controller;
    setExporting(true);
    setExportError('');
    try {
      const blob = await adminFeedbackCsv(query, controller.signal);
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = '仙林食光-反馈.csv';
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      if (!controller.signal.aborted)
        setExportError(cause instanceof Error ? cause.message : '导出反馈失败。');
    } finally {
      exportRequest.current = null;
      if (!controller.signal.aborted) setExporting(false);
    }
  }

  async function markProcessed(id: string) {
    if (!writes || processing) return;
    setProcessing(id);
    setProcessError('');
    setNotice('');
    onBusy(true);
    try {
      await change(`${api}/${encodeURIComponent(id)}`, 'PATCH', { status: 'processed' });
      setRows((current) => current.filter((item) => item.id !== id));
      setPreview((current) => (current?.feedbackId === id ? null : current));
      setNotice('已标记为已处理。');
    } catch (cause) {
      setProcessError(cause instanceof Error ? cause.message : '更新反馈状态失败。');
    } finally {
      setProcessing(null);
      onBusy(false);
    }
  }

  return (
    <section aria-label="反馈记录" aria-busy={loading || !!processing}>
      <div className="admin-feedback-toolbar">
        <div className="admin-feedback-status" role="group" aria-label="反馈状态">
          {(Object.keys(statuses) as Status[]).map((key) => (
            <button
              type="button"
              key={key}
              className="xhs-filter-pill"
              aria-pressed={key === status}
              disabled={!!processing || exporting}
              onClick={() => chooseStatus(key)}
            >
              {statuses[key]}
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={invalidDates || exporting || !!processing}
          onClick={() => void exportResults()}
        >
          {exporting ? '正在导出…' : '导出 CSV'}
        </button>
      </div>
      <div className="admin-feedback-filters" role="group" aria-label="反馈筛选">
        <label>
          分类
          <select
            value={filters.category}
            disabled={!!processing || exporting}
            onChange={(event) => chooseFilters({ ...filters, category: event.target.value })}
          >
            <option value="">全部分类</option>
            {Object.entries(feedbackCategories).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          食堂
          <select
            value={filters.venueId}
            disabled={!!processing || exporting || !venues.size}
            onChange={(event) =>
              chooseFilters({ ...filters, venueId: event.target.value, stallId: '' })
            }
          >
            <option value="">全部食堂</option>
            {[...venues].map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          窗口
          <select
            value={filters.stallId}
            disabled={!!processing || exporting || !stalls.size}
            onChange={(event) => chooseFilters({ ...filters, stallId: event.target.value })}
          >
            <option value="">全部窗口</option>
            {[...stalls].map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          开始日期
          <input
            type="date"
            value={filters.from}
            disabled={!!processing || exporting}
            aria-invalid={invalidDates}
            onChange={(event) => chooseFilters({ ...filters, from: event.target.value })}
          />
        </label>
        <label>
          结束日期
          <input
            type="date"
            value={filters.to}
            disabled={!!processing || exporting}
            aria-invalid={invalidDates}
            onChange={(event) => chooseFilters({ ...filters, to: event.target.value })}
          />
        </label>
        {filterActive && (
          <button
            type="button"
            disabled={!!processing || exporting}
            onClick={() => chooseFilters(noFilters)}
          >
            清空筛选
          </button>
        )}
      </div>
      {invalidDates && (
        <p className="community-error" role="alert">
          结束日期不能早于开始日期。
        </p>
      )}
      {optionsError && (
        <p className="community-error" role="alert">
          地点筛选选项加载失败。{optionsError}{' '}
          <button type="button" onClick={() => setOptionsRetry((value) => value + 1)}>
            重试地点筛选
          </button>
        </p>
      )}
      {exportError && (
        <p className="community-error" role="alert">
          {exportError}
        </p>
      )}
      {loadError && (
        <p className="community-error" role="alert">
          {loadError}{' '}
          <button type="button" onClick={() => setRetry((value) => value + 1)}>
            重试
          </button>
        </p>
      )}
      {processError && (
        <p className="community-error" role="alert">
          {processError}
        </p>
      )}
      {notice && (
        <p className="community-notice" role="status">
          {notice}
        </p>
      )}
      {!loading && !loadError && !invalidDates && !rows.length && !next && (
        <p>{filterActive ? '没有符合筛选条件的反馈。' : `暂无${statuses[status]}反馈。`}</p>
      )}
      <div className="xhs-admin-comments">
        {rows.map((item) => (
          <article className="xhs-admin-card" key={item.id}>
            <details
              className="admin-feedback-item"
              onToggle={(event) => {
                if (!event.currentTarget.open)
                  setPreview((current) => (current?.feedbackId === item.id ? null : current));
              }}
            >
              <summary>
                <strong>{feedbackCategories[item.category]}</strong>{' '}
                <time dateTime={item.createdAt}>
                  {feedbackTime.format(new Date(item.createdAt))}
                </time>
                {(item.venueName || item.stallName || item.location) && (
                  <small>
                    位置：
                    {[item.venueName, item.stallName, item.location].filter(Boolean).join(' · ')}
                  </small>
                )}
              </summary>
              {item.source && <small>来源：{feedbackSources[item.source]}</small>}
              <p className="xhs-admin-comment-body">{item.body}</p>
              {!!item.attachments?.length && (
                <ul className="admin-feedback-attachments" aria-label="反馈附件">
                  {item.attachments.map((attachment) => {
                    const active =
                      preview?.feedbackId === item.id && preview.attachmentId === attachment.id;
                    return (
                      <li key={attachment.id}>
                        <div className="admin-feedback-attachment-actions">
                          <span>{attachment.name}</span>
                          {previewTypes.has(attachment.contentType) && (
                            <button
                              type="button"
                              aria-label={`${active ? '关闭预览' : '预览'} ${attachment.name}`}
                              aria-expanded={active}
                              onClick={() =>
                                setPreview(
                                  active
                                    ? null
                                    : { feedbackId: item.id, attachmentId: attachment.id },
                                )
                              }
                            >
                              {active ? '关闭预览' : '预览'}
                            </button>
                          )}
                          <a
                            href={adminFeedbackAttachmentUrl(item.id, attachment.id)}
                            aria-label={`下载 ${attachment.name}`}
                          >
                            下载
                          </a>
                        </div>
                        {active && (
                          <AttachmentPreview feedbackId={item.id} attachment={attachment} />
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {status === 'pending' && writes && (
                <button
                  type="button"
                  disabled={!!processing || loading || exporting}
                  onClick={() => void markProcessed(item.id)}
                >
                  {processing === item.id ? '正在更新…' : '标记已处理'}
                </button>
              )}
            </details>
          </article>
        ))}
      </div>
      {loading && <p role="status">正在加载反馈…</p>}
      {next && !loading && !loadError && (
        <button
          type="button"
          className="xhs-admin-more"
          disabled={!!processing || exporting}
          onClick={() => setBefore(next)}
        >
          加载更多
        </button>
      )}
    </section>
  );
}
