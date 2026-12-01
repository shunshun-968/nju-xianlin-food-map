import { useState } from 'react';
import { avatarUrl } from '../../services/community';

const palettes = [
  { bg: 'linear-gradient(135deg, #ff7a8a 0%, #ff4d6d 100%)', fg: '#ffffff' },
  { bg: 'linear-gradient(135deg, #8b63a8 0%, #5b3d70 100%)', fg: '#ffffff' },
  { bg: 'linear-gradient(135deg, #ff9f68 0%, #f26a4f 100%)', fg: '#ffffff' },
  { bg: 'linear-gradient(135deg, #56b896 0%, #2f8f73 100%)', fg: '#ffffff' },
  { bg: 'linear-gradient(135deg, #6ba3e8 0%, #4477c4 100%)', fg: '#ffffff' },
  { bg: 'linear-gradient(135deg, #d8965c 0%, #b86f35 100%)', fg: '#ffffff' },
];

function firstChar(name?: string | null): string {
  const trimmed = (name || '').trim();
  if (!trimmed) return '食';
  return Array.from(trimmed)[0] || '食';
}

function pickPalette(name?: string | null) {
  const text = (name || '食').trim();
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  return palettes[hash % palettes.length];
}

export function UserAvatar({
  nickname,
  avatarId,
  size = 36,
  className = '',
}: {
  nickname?: string | null;
  avatarId?: string | null;
  size?: number;
  className?: string;
}) {
  const [failedId, setFailedId] = useState<string | null>(null);
  const showImage = !!avatarId && failedId !== avatarId;
  const palette = pickPalette(nickname);
  const initial = firstChar(nickname);

  return (
    <span
      className={`xhs-avatar${className ? ` ${className}` : ''}`}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(11, Math.round(size * 0.44)),
        background: showImage ? undefined : palette.bg,
        color: showImage ? undefined : palette.fg,
      }}
      aria-hidden="true"
    >
      {showImage ? (
        <img
          src={avatarUrl(avatarId)}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          onError={() => setFailedId(avatarId)}
        />
      ) : (
        <span>{initial}</span>
      )}
    </span>
  );
}
