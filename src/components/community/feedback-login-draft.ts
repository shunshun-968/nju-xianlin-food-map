import { feedbackCategories, feedbackSources, type FeedbackDraft } from './feedback';
import { readPhotoDraft, savePhotoDraft } from './photo-draft';

const textKey = 'foodmap:feedback:login-draft';
const photoKey = 'foodmap:feedback:login-draft:attachments';
const lifetime = 86_400_000;

type StoredDraft = Omit<FeedbackDraft, 'attachments'> & {
  attachmentCount: number;
  expiresAt: number;
};

function readStoredDraft(): StoredDraft | null {
  try {
    const stored = sessionStorage.getItem(textKey);
    if (!stored) return null;
    const draft = JSON.parse(stored) as StoredDraft | null;
    if (
      !draft ||
      typeof draft.expiresAt !== 'number' ||
      draft.expiresAt <= Date.now() ||
      typeof draft.entry?.source !== 'string' ||
      !Object.hasOwn(feedbackSources, draft.entry.source) ||
      (draft.entry.venueId !== undefined && typeof draft.entry.venueId !== 'string') ||
      (draft.entry.stallId !== undefined && typeof draft.entry.stallId !== 'string') ||
      typeof draft.category !== 'string' ||
      (draft.category !== '' && !Object.hasOwn(feedbackCategories, draft.category)) ||
      typeof draft.venueId !== 'string' ||
      typeof draft.stallId !== 'string' ||
      typeof draft.location !== 'string' ||
      typeof draft.body !== 'string' ||
      !Number.isInteger(draft.attachmentCount) ||
      draft.attachmentCount < 0
    )
      return null;
    return draft;
  } catch {
    return null;
  }
}

export function hasFeedbackLoginDraft() {
  return readStoredDraft() !== null;
}

export async function saveFeedbackLoginDraft({ attachments, ...fields }: FeedbackDraft) {
  try {
    await savePhotoDraft(photoKey, attachments);
  } catch {
    throw Error('当前浏览器无法保存附件。请移除附件，登录后再添加。');
  }
  try {
    const stored: StoredDraft = {
      ...fields,
      attachmentCount: attachments.length,
      expiresAt: Date.now() + lifetime,
    };
    sessionStorage.setItem(textKey, JSON.stringify(stored));
  } catch {
    clearFeedbackLoginDraft();
    throw Error('当前浏览器无法保存反馈草稿，请登录后再填写。');
  }
}

export async function readFeedbackLoginDraft(): Promise<{
  draft: FeedbackDraft | null;
  error: string;
}> {
  const stored = readStoredDraft();
  if (!stored) return { draft: null, error: '' };
  const { attachmentCount, expiresAt, ...fields } = stored;
  let attachments: File[] = [];
  if (attachmentCount) {
    try {
      attachments = (await readPhotoDraft(photoKey)).filter((file) => file instanceof File);
    } catch {
      // The text remains available if attachment storage was cleared or disabled.
    }
  }
  if (Date.now() >= expiresAt) return { draft: null, error: '' };
  return {
    draft: { ...fields, attachments },
    error: attachments.length === attachmentCount ? '' : '部分附件无法恢复，请重新添加。',
  };
}

export function clearFeedbackLoginDraft() {
  try {
    sessionStorage.removeItem(textKey);
  } catch {
    // Keep the in-memory draft usable when browser storage becomes unavailable.
  }
  void savePhotoDraft(photoKey, []);
}
