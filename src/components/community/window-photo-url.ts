import { mediaUrl } from '../../domain';
import { officialImageUrl } from '../../services/community';

export function windowPhotoUrl(key: string) {
  const upload = /^official-upload\/([a-f0-9-]{36})\.webp$/.exec(key);
  if (upload) return officialImageUrl(upload[1]);
  const staticMediaBase = `${import.meta.env.BASE_URL}media`;
  const apiBase = import.meta.env.VITE_API_URL;
  const base =
    key.startsWith('windows/') && import.meta.env.VITE_DATA_SOURCE === 'api' && apiBase
      ? `${apiBase.replace(/\/$/, '')}/media`
      : import.meta.env.VITE_MEDIA_BASE_URL || staticMediaBase;
  return mediaUrl(key, base);
}
