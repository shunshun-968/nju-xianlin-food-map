import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import {
  clearFeedbackLoginDraft,
  hasFeedbackLoginDraft,
  readFeedbackLoginDraft,
  saveFeedbackLoginDraft,
} from '../src/components/community/feedback-login-draft';
import type { FeedbackDraft } from '../src/components/community/feedback';

const key = 'foodmap:feedback:login-draft';
const draft: FeedbackDraft = {
  entry: { source: 'menu', venueId: 'v-10', stallId: 'w-2' },
  category: 'menu',
  venueId: 'v-10',
  stallId: 'w-2',
  location: '一楼',
  body: '  菜单有变动\n',
  attachments: [],
};

function useSessionStorage(t: TestContext) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (name: string) => values.get(name) ?? null,
      setItem: (name: string, value: string) => values.set(name, value),
      removeItem: (name: string) => values.delete(name),
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  });
  return values;
}

test('feedback login drafts keep the original entry, editable fields and whitespace', async (t) => {
  const storage = useSessionStorage(t);
  storage.set('foodmap:comment:w-2', '保留其他草稿');
  await saveFeedbackLoginDraft(draft);
  assert.equal(hasFeedbackLoginDraft(), true);
  assert.deepEqual(await readFeedbackLoginDraft(), { draft, error: '' });

  clearFeedbackLoginDraft();
  assert.equal(hasFeedbackLoginDraft(), false);
  assert.equal(storage.get('foodmap:comment:w-2'), '保留其他草稿');
});

test('feedback login drafts keep recoverable text when their attachments are unavailable', async (t) => {
  const storage = useSessionStorage(t);
  await saveFeedbackLoginDraft(draft);
  const stored = JSON.parse(storage.get(key)!);
  storage.set(key, JSON.stringify({ ...stored, attachmentCount: 1 }));

  const restored = await readFeedbackLoginDraft();
  assert.deepEqual(restored.draft, draft);
  assert.match(restored.error, /无法恢复/);
});

test('an attachment storage failure rejects the login handoff', async (t) => {
  useSessionStorage(t);
  const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: undefined });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'indexedDB', original);
    else Reflect.deleteProperty(globalThis, 'indexedDB');
  });

  await assert.rejects(
    saveFeedbackLoginDraft({ ...draft, attachments: [new File(['%PDF-1.4'], '菜单.pdf')] }),
    /无法保存附件/,
  );
  assert.equal(hasFeedbackLoginDraft(), false);
});

test('expired or corrupt feedback login drafts are ignored', async (t) => {
  const storage = useSessionStorage(t);
  await saveFeedbackLoginDraft(draft);
  const stored = JSON.parse(storage.get(key)!);
  storage.set(key, JSON.stringify({ ...stored, expiresAt: 0 }));
  assert.equal(hasFeedbackLoginDraft(), false);
  assert.deepEqual(await readFeedbackLoginDraft(), { draft: null, error: '' });

  storage.set(key, '{}');
  assert.equal(hasFeedbackLoginDraft(), false);
});
