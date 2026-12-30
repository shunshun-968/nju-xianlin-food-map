export type Account = {
  user: {
    nickname: string;
    role: 'member' | 'moderator' | 'admin';
    avatarId?: string | null;
    avatarColor?: number | null;
    draftScope: string;
    campusAccount?: string;
  } | null;
  loginAvailable: boolean;
  loginMode: 'mock' | 'cas' | null;
  writes: boolean;
  expiresAt: string | null;
};
export type AccountStats = {
  comments: number;
  favorites: number;
  receivedLikes: number;
  unreadMessages?: number;
};
export type Page<T> = { items: T[]; next: string | null; totalCount?: number; unreadCount?: number };
export type ContentKind = 'comments' | 'images';
export type CommentImage = { id: string; width: number; height: number };
export type MessageItem = {
  id: string;
  body?: string | null;
  targetExcerpt?: string | null;
  targetImageId?: string | null;
  images?: CommentImage[];
  nickname?: string | null;
  avatarId?: string | null;
  avatarColor?: number | null;
  likes?: number | null;
  liked?: boolean;
  unread?: boolean;
  createdAt?: string;
} & (
  | { kind: 'reply' | 'like'; stallId: string; commentId: string; targetCommentId: string }
  | { kind: 'moderation'; stallId: string | null; commentId: null; targetCommentId: null }
);
export type Content = {
  id: string;
  nickname?: string | null;
  authorAccount?: string | null;
  avatarId?: string | null;
  avatarColor?: number | null;
  body?: string;
  createdAt?: string;
  own?: boolean;
  width?: number;
  height?: number;
  status?: string;
  stallId?: string;
  commentId?: string | null;
  images?: CommentImage[];
  parentId?: string | null;
  parentExcerpt?: string;
  rootId?: string | null;
  replyToNickname?: string | null;
  likes?: number;
  liked?: boolean;
  replyCount?: number;
  replies?: Content[];
};
export type Favorite = {
  id: string;
  floorId: string | null;
  venueId: string | null;
  name: string | null;
  floorName: string | null;
  venueName: string | null;
  available: boolean;
};

const labels: Record<string, string> = {
  LOGIN_REQUIRED: '请先登录。',
  LOGIN_UNAVAILABLE: '校园账号登录暂未开放。',
  INVALID_LOGIN_STATE: '登录已过期，请重新登录。',
  INVALID_MOCK_USER: '模拟账号配置有误，请检查本地测试环境。',
  SERVICE_UNAVAILABLE: '服务暂不可用，请稍后重试。',
  WRITES_DISABLED: '互动暂未开放。',
  STAFF_REQUIRED: '当前账号没有审核或维护权限。',
  STALL_NOT_FOUND: '此窗口已下线或暂未发布。',
  CONTENT_NOT_FOUND: '这条内容已变更或下线。',
  RATE_LIMIT: '操作太频繁，请稍后重试。',
  UPLOAD_QUOTA: '今天的图片上传额度已用完。',
  UPLOAD_BUSY: '图片处理繁忙，请稍后重试。',
  INVALID_IMAGE: '图片损坏、尺寸过大或包含动画。',
  INVALID_COMMENT_FORM: '评论和照片无法读取，请重新选择照片。',
  TOO_MANY_PHOTOS: '一条评论最多添加 4 张照片。',
  UNSUPPORTED_IMAGE: '请选择 JPEG、PNG 或 WebP 图片。',
  INVALID_FEEDBACK_FORM: '无法读取反馈或附件，请检查后再试。',
  INVALID_FEEDBACK_SOURCE: '反馈入口已失效，请关闭表单后重新打开。',
  INVALID_FEEDBACK_LOCATION: '所选餐饮地点或窗口已变更，请重新选择。',
  INVALID_FEEDBACK_SUBMISSION: '反馈提交标识无效，请关闭表单后重新填写。',
  INVALID_FEEDBACK_FILTER: '筛选条件无效，请检查分类、地点和日期范围。',
  FEEDBACK_EXPORT_LIMIT: '结果超过 5000 条，请缩小筛选范围后再导出。',
  FEEDBACK_SUBMISSION_CONFLICT: '这次提交与先前收到的内容不一致，请修改后重试。',
  TOO_MANY_ATTACHMENTS: '一条反馈最多添加 3 个附件。',
  UNSUPPORTED_ATTACHMENT: '附件须为 JPG、PNG、WebP 图片或 PDF 文件。',
  BODY_TOO_LARGE: '提交内容超过大小限制。',
  INVALID_TEXT: '请检查文字内容和长度。',
  INVALID_PARENT: '回复的目标评论无效。',
  INVALID_PRICE: '请填写有效的菜品价格。',
  INVALID_OFFICIAL_IMAGE: '请检查窗口图片和排列顺序。',
  INVALID_TAGS: '请从常用话题中选择窗口标签。',
  TOO_MANY_OFFICIAL_IMAGES: '每个窗口最多发布 12 张官方图片。',
  PROFILE_CHANGED: '窗口资料已有更新。请重置为最新版本后重试。',
  PHOTO_ALREADY_PUBLISHED: '照片已发布，请从编辑器移除后发布更新。',
  DUPLICATE_DISH: '同一窗口的菜品名称不能重复。',
  MAINTENANCE: '站点维护中，稍后可再次提交。',
};

function apiBase() {
  if ((import.meta.env.VITE_DATA_SOURCE || 'mock') !== 'api' || !import.meta.env.VITE_API_URL)
    return null;
  const url = new URL(import.meta.env.VITE_API_URL, window.location.origin);
  return url.origin === window.location.origin ? url.href.replace(/\/$/, '') : null;
}

export const communityAvailable = () => apiBase() !== null;
export const sessionRejected = 'foodmap:session-rejected';
const loginReturnKey = 'foodmap:login-return';

export function readLoginError(): string {
  const url = new URL(window.location.href);
  const status = url.searchParams.get('authError');
  let previous: string | null = null;
  try {
    previous = sessionStorage.getItem(loginReturnKey);
    sessionStorage.removeItem(loginReturnKey);
  } catch {
    // The server's signed return path works without browser storage.
  }
  if (!status) return '';
  url.searchParams.delete('authError');
  const fallback = previous?.startsWith('/') ? new URL(previous, url.origin) : null;
  window.history.replaceState(
    window.history.state,
    '',
    status === 'expired' && !url.search && !url.hash && fallback?.origin === url.origin
      ? fallback
      : url,
  );
  return status === 'expired'
    ? '登录请求已过期，请重新登录。'
    : status === 'unavailable'
      ? '暂时无法完成登录，请稍后重试。'
      : '统一身份认证未完成，请重新登录。';
}

export function imageUrl(id: string) {
  return `${apiBase()}/api/community/images/${encodeURIComponent(id)}/file`;
}

export function officialImageUrl(id: string) {
  const base = apiBase();
  return base && `${base}/api/community/official-images/${encodeURIComponent(id)}/file`;
}

export function adminCommentImageUrl(id: string) {
  return `${apiBase()}/api/community/admin/comment-images/${encodeURIComponent(id)}/file`;
}

function adminFeedbackAttachmentPath(feedbackId: string, attachmentId: string) {
  return `/api/community/admin/feedback/${encodeURIComponent(feedbackId)}/attachments/${encodeURIComponent(attachmentId)}`;
}

export function adminFeedbackAttachmentUrl(feedbackId: string, attachmentId: string) {
  return `${apiBase()}${adminFeedbackAttachmentPath(feedbackId, attachmentId)}`;
}

export function avatarUrl(id: string) {
  return `${apiBase()}/api/community/avatars/${encodeURIComponent(id)}/file`;
}

export function sendPresence(clientId: string, leaving = false) {
  const base = apiBase();
  if (!base) return;
  const endpoint = `${base}/api/community/presence`;
  const payload = JSON.stringify(leaving ? { clientId, leaving: true } : { clientId });
  if (leaving && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    navigator.sendBeacon(endpoint, new Blob([payload], { type: 'application/json' }));
    return;
  }
  void fetch(endpoint, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
    keepalive: leaving,
  }).catch(() => {});
}

async function requestResponse(path: string, init?: RequestInit) {
  const base = apiBase();
  if (!base) throw Error(labels.LOGIN_UNAVAILABLE);
  const res = await fetch(`${base}${path}`, { ...init, credentials: 'same-origin' }).catch(
    (error) => {
      if (init?.signal?.aborted) throw error;
      throw Error('无法连接服务，请稍后重试。');
    },
  );
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    if (res.status === 401 && data?.error === 'LOGIN_REQUIRED')
      window.dispatchEvent(new Event(sessionRejected));
    throw Error(labels[data?.error] ?? `服务暂不可用（${res.status}）`);
  }
  return res;
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await requestResponse(path, init);
  const data = await res.json().catch(() => null);
  if (data === null) throw Error('服务响应异常，请稍后重试。');
  return data as T;
}

export async function adminFeedbackCsv(query: string, signal: AbortSignal) {
  const res = await requestResponse(`/api/community/admin/feedback/export?${query}`, { signal });
  if (!res.headers.get('Content-Type')?.startsWith('text/csv'))
    throw Error('未收到 CSV 导出文件，请稍后重试。');
  return res.blob();
}

export async function adminFeedbackAttachment(
  feedbackId: string,
  attachmentId: string,
  signal: AbortSignal,
) {
  const res = await requestResponse(adminFeedbackAttachmentPath(feedbackId, attachmentId), { signal });
  if (res.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/octet-stream')
    throw Error('无法读取附件，请试试下载。');
  return res.blob();
}

export function change<T = unknown>(path: string, method: string, data?: object): Promise<T> {
  return request<T>(
    path,
    data === undefined
      ? { method }
      : {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        },
  );
}

export async function startLogin() {
  const base = apiBase();
  if (!base) throw Error(labels.LOGIN_UNAVAILABLE);
  const session = await request<Account>('/auth/session');
  if (!session.loginAvailable) throw Error(labels.LOGIN_UNAVAILABLE);
  const { pathname, search, hash } = window.location;
  const url = new URL(`${base}/auth/login`);
  const returnPath = `${pathname}${search}${hash}`;
  url.searchParams.set('return', returnPath);
  try {
    sessionStorage.setItem(loginReturnKey, returnPath);
  } catch {
    // Return navigation is also stored in the server's signed login flow.
  }
  window.location.assign(url.href);
}
