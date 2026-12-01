export type Account = {
  user: {
    nickname: string;
    role: 'member' | 'moderator' | 'admin';
    avatarId?: string | null;
  } | null;
  loginAvailable: boolean;
  writes: boolean;
};
export type AccountStats = {
  comments: number;
  favorites: number;
  receivedLikes: number;
};
export type Page<T> = { items: T[]; next: string | null; totalCount?: number };
export type ContentKind = 'comments' | 'images';
export type CommentImage = { id: string; width: number; height: number };
export type Content = {
  id: string;
  nickname?: string | null;
  avatarId?: string | null;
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
  BODY_TOO_LARGE: '提交内容超过大小限制。',
  INVALID_TEXT: '请检查文字内容和长度。',
  INVALID_PARENT: '回复的目标评论无效。',
  INVALID_PRICE: '请填写有效的菜品价格。',
  INVALID_OFFICIAL_IMAGE: '请填写已发布的官方图片资源路径。',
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
export const mockLogin =
  import.meta.env.VITE_COMMUNITY_MOCK_LOGIN === '1' &&
  ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);

export function imageUrl(id: string) {
  return `${apiBase()}/api/community/images/${encodeURIComponent(id)}/file`;
}

export function avatarUrl(id: string) {
  return `${apiBase()}/api/community/avatars/${encodeURIComponent(id)}/file`;
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const base = apiBase();
  if (!base) throw Error(labels.LOGIN_UNAVAILABLE);
  const res = await fetch(`${base}${path}`, { ...init, credentials: 'same-origin' }).catch(
    (error) => {
      if (init?.signal?.aborted) throw error;
      throw Error('无法连接服务，请稍后重试。');
    },
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Error(labels[data?.error] ?? `服务暂不可用（${res.status}）`);
  if (data === null) throw Error('服务响应异常，请稍后重试。');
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

export async function startLogin() {
  const base = apiBase();
  if (!base) throw Error(labels.LOGIN_UNAVAILABLE);
  const session = await request<Account>('/auth/session');
  if (!session.loginAvailable) throw Error(labels.LOGIN_UNAVAILABLE);
  const { pathname, search, hash } = window.location;
  const url = new URL(`${base}/auth/login`);
  url.searchParams.set('return', `${pathname}${search}${hash}`);
  if (mockLogin) {
    // 本地模拟回调同源，可在离开草稿之前显示登录错误。
    const result = await fetch(url, {
      credentials: 'same-origin',
      mode: 'same-origin',
    }).catch(() => {
      throw Error('无法连接模拟登录服务，请重试。');
    });
    if (!result.ok) {
      const data = await result.json().catch(() => null);
      throw Error(labels[data?.error] ?? '模拟登录失败，请重试。');
    }
    const signedIn = await request<Account>('/auth/session');
    if (!signedIn.user) throw Error('未建立登录会话，请重试。');
    window.location.reload();
    return;
  }
  window.location.assign(url.href);
}
