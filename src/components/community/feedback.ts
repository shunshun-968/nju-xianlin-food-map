export const feedbackCategories = {
  dining: '餐饮与食堂',
  experience: '网站与地图',
  menu: '菜单纠错',
  other: '其他',
} as const;

export type FeedbackCategory = keyof typeof feedbackCategories;

export const feedbackSources = {
  home: '顶部导航',
  venue: '食堂详情',
  stall: '窗口详情',
  menu: '菜单纠错',
  about: '关于食光',
  account: '个人主页',
} as const;

export type FeedbackSource = keyof typeof feedbackSources;

export type FeedbackEntry = { source: FeedbackSource; venueId?: string; stallId?: string };

export type FeedbackDraft = {
  entry: FeedbackEntry;
  category: FeedbackCategory | '';
  venueId: string;
  stallId: string;
  location: string;
  body: string;
  attachments: File[];
};
