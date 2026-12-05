import { mediaUrl } from '../../domain';
import { officialImageUrl } from '../../services/community';

export function windowPhotoUrl(key: string) {
  const upload = /^official-upload\/([a-f0-9-]{36})\.webp$/.exec(key);
  return upload
    ? officialImageUrl(upload[1])
    : mediaUrl(key, import.meta.env.VITE_MEDIA_BASE_URL || '/media');
}
