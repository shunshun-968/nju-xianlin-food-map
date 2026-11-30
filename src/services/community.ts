export type Account = {
  user: { nickname: string; role: 'member' | 'moderator' | 'admin' } | null;
  loginAvailable: boolean;
  writes: boolean;
};
export type Page<T> = { items: T[]; next: string | null };
export type ContentKind = 'comments' | 'images' | 'reports';
export type Content = {
  id: string;
  nickname?: string | null;
  body?: string;
  own?: boolean;
  width?: number;
  height?: number;
  status?: string;
  revision?: number;
  stallId?: string;
  commentId?: string | null;
  reportedBody?: string | null;
  imageId?: string | null;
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
  WRITES_DISABLED: '互动暂未开放。',
  STAFF_REQUIRED: '当前账号没有审核或维护权限。',
  STALL_NOT_FOUND: '此窗口已下线或暂未发布。',
  CONTENT_NOT_FOUND: '这条内容已变更或下线。',
  RATE_LIMIT: '操作太频繁，请稍后重试。',
  UPLOAD_QUOTA: '今天的图片上传额度已用完。',
  UPLOAD_BUSY: '图片处理繁忙，请稍后重试。',
  INVALID_IMAGE: '图片损坏、尺寸过大或包含动画。',
  UNSUPPORTED_IMAGE: '请选择 JPEG、PNG 或 WebP 图片。',
  BODY_TOO_LARGE: '提交内容超过大小限制。',
  INVALID_TEXT: '请检查文字内容和长度。',
  INVALID_PRICE: '请填写有效的菜品价格。',
  INVALID_OFFICIAL_IMAGE: '请填写已发布的官方图片资源路径。',
  DUPLICATE_DISH: '同一窗口的菜品名称不能重复。',
  REVIEW_CHANGED: '内容刚刚发生变化，请刷新列表后重新审核。',
  MAINTENANCE: '站点维护中，稍后可再次提交。',
};

function apiBase() {
  if ((import.meta.env.VITE_DATA_SOURCE || 'mock') !== 'api' || !import.meta.env.VITE_API_URL)
    return null;
  const url = new URL(import.meta.env.VITE_API_URL, window.location.origin);
  return url.origin === window.location.origin ? url.href.replace(/\/$/, '') : null;
}

export const communityAvailable = () => apiBase() !== null;

export function imageUrl(id: string) {
  return `${apiBase()}/api/community/images/${encodeURIComponent(id)}/file`;
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const base = apiBase();
  if (!base) throw Error(labels.LOGIN_UNAVAILABLE);
  const res = await fetch(`${base}${path}`, { ...init, credentials: 'same-origin' });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Error(labels[data?.error] ?? `服务暂不可用（${res.status}）`);
  return data as T;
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

export function startLogin() {
  const base = apiBase();
  if (!base) return;
  const { pathname, search, hash } = window.location;
  const url = new URL(`${base}/auth/login`);
  url.searchParams.set('return', `${pathname}${search}${hash}`);
  window.location.assign(url.href);
}
