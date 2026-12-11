import { useState } from 'react';
import { avatarUrl } from '../../services/community';

const palettes = [
  { bg: '#ffda58', fg: '#4c3407' },
  { bg: '#376fc6', fg: '#ffffff' },
  { bg: '#247a54', fg: '#ffffff' },
  { bg: '#bf3d68', fg: '#ffffff' },
  { bg: '#794bb4', fg: '#ffffff' },
  { bg: '#b45724', fg: '#ffffff' },
];

export function UserAvatar({
  avatarColor,
  avatarId,
  size = 36,
  className = '',
}: {
  avatarColor?: number | null;
  avatarId?: string | null;
  size?: number;
  className?: string;
}) {
  const [failedId, setFailedId] = useState<string | null>(null);
  const showImage = !!avatarId && failedId !== avatarId;
  const palette = palettes[avatarColor ?? 5] ?? palettes[5];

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
          decoding="async"
          onError={() => setFailedId(avatarId)}
        />
      ) : (
        <span>食</span>
      )}
    </span>
  );
}
