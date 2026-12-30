const storeName = 'attachments';
const writes = new Map<string, Promise<void>>();

export function savePhotoDraft(key: string, files: File[]) {
  const pending = (writes.get(key) ?? Promise.resolve())
    .catch(() => {})
    .then(() => writePhotoDraft(key, files))
    .catch((error) => {
      if (files.length) throw error;
    });
  writes.set(key, pending);
  void pending.then(
    () => {
      if (writes.get(key) === pending) writes.delete(key);
    },
    () => {},
  );
  return pending;
}

export async function prepareCommentDraft(stallId: string | null) {
  if (!stallId) return;
  try {
    await writes.get(`foodmap:comment:${stallId}:photos`);
  } catch {
    throw Error('当前浏览器无法保存草稿照片。请先移除照片，登录后再添加。');
  }
}

function openDrafts() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('foodmap-comment-drafts', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(storeName).createIndex('expiresAt', 'expiresAt');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function readPhotoDraft(key: string): Promise<File[]> {
  const id = sessionStorage.getItem(key);
  if (!id) return [];
  const db = await openDrafts();
  try {
    return await new Promise<File[]>((resolve, reject) => {
      const request = db.transaction(storeName).objectStore(storeName).get(id);
      request.onsuccess = () => {
        const record = request.result;
        resolve(record?.expiresAt > Date.now() ? record.files : []);
      };
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function writePhotoDraft(key: string, files: File[]) {
  const previous = sessionStorage.getItem(key);
  if (!files.length) {
    sessionStorage.removeItem(key);
    if (!previous) return;
  }
  const id = previous ?? crypto.randomUUID();
  const db = await openDrafts();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const expired = store.index('expiresAt').getAllKeys(IDBKeyRange.upperBound(Date.now()));
      expired.onsuccess = () => {
        for (const key of expired.result) if (key !== id) store.delete(key);
      };
      if (files.length) store.put({ files, expiresAt: Date.now() + 86_400_000 }, id);
      else store.delete(id);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    if (files.length) sessionStorage.setItem(key, id);
  } finally {
    db.close();
  }
}
