import { useState, type FormEvent } from 'react';
import { change } from '../../services/community';

const reasons = ['广告引流', '人身攻击', '无关内容', '图片违规'];
type Action = 'rejected' | 'approved' | 'delete';
const labels = { rejected: '下架', approved: '恢复公开', delete: '永久删除' };

export function ModerationActions({
  id,
  status = 'approved',
  disabled,
  onBusy,
  onChanged,
}: {
  id: string;
  status?: string;
  disabled?: boolean;
  onBusy?: (busy: boolean) => void;
  onChanged: (message: string) => void;
}) {
  const [action, setAction] = useState<Action | null>(null);
  const [reason, setReason] = useState('');
  const [notify, setNotify] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function choose(next: Action) {
    setAction(next);
    setReason('');
    setNotify(false);
    setError('');
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!action || disabled || busy) return;
    setError('');
    setBusy(true);
    onBusy?.(true);
    try {
      const path = `/api/community/admin/comments/${encodeURIComponent(id)}`;
      const data = { reason: reason.trim(), notify };
      if (action === 'delete') await change(path, 'DELETE', data);
      else await change(path, 'PATCH', { status: action, ...data });
      setAction(null);
      onChanged(`评论已${labels[action]}。`);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
      onBusy?.(false);
    }
  }

  if (!action)
    return (
      <div className="xhs-mod-actions">
        <button
          type="button"
          disabled={disabled}
          onClick={() => choose(status === 'approved' ? 'rejected' : 'approved')}
        >
          {status === 'approved' ? '下架' : '恢复公开'}
        </button>
        <button
          type="button"
          className="xhs-admin-danger"
          disabled={disabled}
          onClick={() => choose('delete')}
        >
          删除
        </button>
      </div>
    );

  return (
    <form className="xhs-mod-form" onSubmit={submit}>
      {action === 'delete' && <p>永久删除这条评论、子回复和关联图片。</p>}
      {action !== 'approved' && (
        <>
          <div className="xhs-choice-pills" aria-label="处置原因">
            {reasons.map((value) => (
              <button
                key={value}
                type="button"
                disabled={busy}
                aria-pressed={reason === value}
                onClick={() => setReason(reason === value ? '' : value)}
              >
                {value}
              </button>
            ))}
          </div>
          <input
            aria-label="处置原因"
            maxLength={1000}
            placeholder="处置原因（选填）"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            disabled={busy}
          />
          <label className="xhs-mod-notify">
            <input
              type="checkbox"
              checked={notify}
              disabled={busy}
              onChange={(e) => setNotify(e.target.checked)}
            />
            通知评论作者
          </label>
        </>
      )}
      {error && (
        <p className="community-error" role="alert">
          {error}
        </p>
      )}
      <div className="xhs-mod-actions">
        <button type="submit" className="xhs-admin-primary" disabled={busy || disabled}>
          确认{labels[action]}
        </button>
        <button type="button" disabled={busy} onClick={() => setAction(null)}>
          取消
        </button>
      </div>
    </form>
  );
}
