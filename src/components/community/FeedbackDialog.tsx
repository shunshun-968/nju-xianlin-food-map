import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Catalog } from '../../domain';
import { change, request } from '../../services/community';
import { UiIcon } from '../UiIcon';
import {
  feedbackCategories,
  type FeedbackCategory,
  type FeedbackDraft,
  type FeedbackEntry,
} from './feedback';
import './feedback.css';

const attachmentTypes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const attachmentExtensions = ['.jpg', '.jpeg', '.png', '.webp', '.pdf'];
const maxAttachments = 3;
const attachmentByteLimit = 8 * 1024 * 1024;

function newSubmissionId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function FeedbackDialog({
  catalog,
  entry,
  initialDraft,
  draftLoading,
  draftError,
  signedIn,
  sessionLoading,
  loginAvailable,
  loginError,
  writes,
  onClose,
  onLogin,
  onSubmitted,
}: {
  catalog: Catalog | null;
  entry: FeedbackEntry;
  initialDraft: FeedbackDraft | null;
  draftLoading: boolean;
  draftError: string;
  signedIn: boolean;
  sessionLoading: boolean;
  loginAvailable: boolean;
  loginError: string;
  writes: boolean;
  onClose: (draft: FeedbackDraft | null) => void;
  onLogin: (draft: FeedbackDraft) => Promise<void>;
  onSubmitted: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const attachmentInput = useRef<HTMLInputElement>(null);
  const lastSubmission = useRef<{ id: string; fields: string; files: File[] } | null>(null);
  const inFlight = useRef(false);
  const [state, setState] = useState<'editing' | 'submitting' | 'received'>('editing');
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<FeedbackDraft>(
    () =>
      initialDraft ?? {
        entry,
        category: entry.source === 'menu' ? 'menu' : '',
        venueId: entry.venueId ?? '',
        stallId: entry.stallId ?? '',
        location: '',
        body: '',
        attachments: [],
      },
  );
  const [attachmentError, setAttachmentError] = useState('');
  const { venueId, stallId, attachments } = draft;
  const submitting = state === 'submitting';
  const floorNames = new Map(
    catalog?.floors
      .filter((floor) => floor.venueId === venueId)
      .map((floor) => [floor.id, floor.name]),
  );
  const windows = catalog?.stalls.filter((stall) => floorNames.has(stall.floorId)) ?? [];
  const venueUnavailable = Boolean(
    catalog && venueId && !catalog.venues.some((venue) => venue.id === venueId),
  );
  const stallUnavailable = Boolean(
    catalog && stallId && !windows.some((stall) => stall.id === stallId),
  );

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => element?.close();
  }, []);

  function close() {
    if (inFlight.current || draftLoading) return;
    const edited =
      draft.body ||
      draft.location ||
      attachments.length > 0 ||
      draft.category !== (draft.entry.source === 'menu' ? 'menu' : '') ||
      venueId !== (draft.entry.venueId ?? '') ||
      stallId !== (draft.entry.stallId ?? '');
    dialog.current?.close();
    onClose(state !== 'received' && edited ? draft : null);
  }

  function addAttachments(selected: FileList | null) {
    if (!selected?.length) return;
    const files = Array.from(selected);
    const next = [...attachments, ...files];
    if (next.length > maxAttachments) {
      setAttachmentError(`最多添加 ${maxAttachments} 个附件。`);
    } else if (files.some((file) => file.size === 0)) {
      setAttachmentError('无法添加空文件，请重新选择。');
    } else if (next.reduce((total, file) => total + file.size, 0) > attachmentByteLimit) {
      setAttachmentError('附件合计不能超过 8 MB。');
    } else if (
      files.some((file) => {
        if (file.type && file.type !== 'application/octet-stream') {
          return !attachmentTypes.includes(file.type);
        }
        return !attachmentExtensions.some((extension) =>
          file.name.toLowerCase().endsWith(extension),
        );
      })
    ) {
      setAttachmentError('请选择 JPG、PNG、WebP 图片或 PDF 文件。');
    } else {
      setAttachmentError('');
      setDraft((current) => ({ ...current, attachments: next }));
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      state !== 'editing' ||
      inFlight.current ||
      draftLoading ||
      sessionLoading ||
      (signedIn ? !writes : !loginAvailable)
    )
      return;
    const { category } = draft;
    const location = draft.location.trim();
    const body = draft.body.trim();
    if (signedIn && (!Object.hasOwn(feedbackCategories, category) || !body)) {
      setError('请选择反馈类型并填写反馈内容。');
      return;
    }
    setError('');
    inFlight.current = true;
    setState('submitting');
    try {
      if (!signedIn) {
        await onLogin(draft);
        setState('editing');
        return;
      }
      const fields = { category, venueId, stallId, location, body, source: draft.entry.source };
      const serialized = JSON.stringify(fields);
      if (
        lastSubmission.current?.fields !== serialized ||
        lastSubmission.current.files !== attachments
      )
        lastSubmission.current = { id: newSubmissionId(), fields: serialized, files: attachments };
      const payload = { ...fields, submissionId: lastSubmission.current.id };
      if (attachments.length) {
        const data = new FormData();
        for (const [name, value] of Object.entries(payload)) data.set(name, value);
        for (const file of attachments) data.append('attachments', file);
        await request('/api/community/feedback', { method: 'POST', body: data });
      } else {
        await change('/api/community/feedback', 'POST', payload);
      }
      setState('received');
      onSubmitted();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作失败，请稍后重试。');
      setState('editing');
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <dialog
      ref={dialog}
      className="foodmap-dialog feedback-dialog"
      aria-labelledby="feedback-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <header className="feedback-heading">
        <h2 id="feedback-title">意见反馈</h2>
        <button
          type="button"
          aria-label="关闭意见反馈"
          onClick={close}
          disabled={submitting || draftLoading}
        >
          <UiIcon name="close" size={18} />
        </button>
      </header>
      {state === 'received' ? (
        <p className="community-notice" role="status">
          反馈已收到。
        </p>
      ) : draftLoading ? (
        <p role="status">正在恢复反馈草稿…</p>
      ) : (
        <form className="feedback-form" aria-busy={submitting} onSubmit={submit}>
          {draftError && (
            <p className="community-error" role="alert">
              {draftError}
            </p>
          )}
          {!signedIn && loginError && (
            <p className="community-error" role="alert">
              {loginError}
            </p>
          )}
          {sessionLoading ? (
            <p role="status">正在检查登录状态…</p>
          ) : !signedIn ? (
            <p className="feedback-draft-note">
              {loginAvailable
                ? '可以先填写，登录后会恢复草稿，由你确认提交。'
                : '登录暂不可用，仍可编辑草稿。'}
            </p>
          ) : (
            initialDraft && (
              <p className="feedback-draft-note" role="status">
                已恢复反馈草稿，请确认后提交。
              </p>
            )
          )}
          <label>
            反馈类型
            <select
              name="category"
              required={signedIn}
              value={draft.category}
              disabled={submitting}
              onChange={(event) => {
                const category = event.currentTarget.value as FeedbackCategory;
                setDraft((current) => ({ ...current, category }));
              }}
            >
              <option value="" disabled>
                请选择
              </option>
              {Object.entries(feedbackCategories).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <div className="feedback-place">
            <label>
              餐饮地点（选填）
              <select
                name="venueId"
                value={venueId}
                disabled={submitting || (!catalog?.venues.length && !venueUnavailable)}
                onChange={(event) => {
                  const venueId = event.currentTarget.value;
                  setDraft((current) => ({ ...current, venueId, stallId: '' }));
                }}
              >
                <option value="">不指定地点</option>
                {venueUnavailable && <option value={venueId}>原地点已不在列表中</option>}
                {catalog?.venues.map((venue) => (
                  <option key={venue.id} value={venue.id}>
                    {venue.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              窗口（选填）
              <select
                name="stallId"
                value={stallId}
                disabled={submitting || (windows.length === 0 && !stallUnavailable)}
                onChange={(event) => {
                  const stallId = event.currentTarget.value;
                  setDraft((current) => ({ ...current, stallId }));
                }}
              >
                <option value="">{venueId ? '不指定窗口' : '请先选择餐饮地点'}</option>
                {stallUnavailable && <option value={stallId}>原窗口已不在列表中</option>}
                {windows.map((stall) => (
                  <option key={stall.id} value={stall.id}>
                    {floorNames.get(stall.floorId)} · {stall.name}
                    {stall.profile?.number ? `（${stall.profile.number}号）` : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label>
            补充位置（选填）
            <input
              name="location"
              maxLength={120}
              placeholder="页面名称、楼层或其他位置说明"
              disabled={submitting}
              value={draft.location}
              onChange={(event) => {
                const location = event.currentTarget.value;
                setDraft((current) => ({ ...current, location }));
              }}
            />
          </label>
          <label>
            反馈内容
            <textarea
              name="body"
              rows={5}
              maxLength={2000}
              required={signedIn}
              disabled={submitting}
              value={draft.body}
              onChange={(event) => {
                const body = event.currentTarget.value;
                setDraft((current) => ({ ...current, body }));
              }}
            />
          </label>
          <div className="feedback-attachments">
            <input
              ref={attachmentInput}
              type="file"
              hidden
              multiple
              accept={[...attachmentTypes, ...attachmentExtensions].join(',')}
              disabled={submitting || (signedIn && !writes)}
              onChange={(event) => {
                addAttachments(event.currentTarget.files);
                event.currentTarget.value = '';
              }}
            />
            <button
              type="button"
              aria-describedby="feedback-attachment-limits"
              disabled={submitting || (signedIn && !writes) || attachments.length >= maxAttachments}
              onClick={() => attachmentInput.current?.click()}
            >
              <UiIcon name="upload" size={15} /> 选择附件（选填）
            </button>
            <p id="feedback-attachment-limits">
              支持 JPG、PNG、WebP 和 PDF，最多 {maxAttachments} 个，合计不超过 8 MB。
            </p>
            {!!attachments.length && (
              <ul aria-label="已选附件">
                {attachments.map((file, index) => (
                  <li key={`${file.name}:${file.lastModified}:${index}`}>
                    <span>{file.name}</span>
                    <button
                      type="button"
                      aria-label={`移除附件 ${file.name}`}
                      disabled={submitting}
                      onClick={() => {
                        setAttachmentError('');
                        setDraft((current) => ({
                          ...current,
                          attachments: current.attachments.filter(
                            (_, position) => position !== index,
                          ),
                        }));
                      }}
                    >
                      移除
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {attachmentError && (
              <p className="community-error" role="alert">
                {attachmentError}
              </p>
            )}
          </div>
          {error && (
            <p className="community-error" role="alert">
              {error}
            </p>
          )}
          {signedIn && !writes && <p role="status">反馈提交暂不可用，请稍后再试。</p>}
          <button
            type="submit"
            className="community-primary"
            disabled={submitting || sessionLoading || (signedIn ? !writes : !loginAvailable)}
          >
            {signedIn
              ? submitting
                ? '正在提交…'
                : '提交反馈'
              : submitting
                ? '正在保存草稿…'
                : '登录后提交'}
          </button>
        </form>
      )}
    </dialog>
  );
}
