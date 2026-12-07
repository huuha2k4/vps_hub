import { useEffect, useState } from 'react';

type UserAvatarProps = {
  fullName: string;
  avatarUrl?: string | null;
  size?: 'sm' | 'md' | 'lg';
};

function getInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function UserAvatar({ fullName, avatarUrl, size = 'md' }: UserAvatarProps) {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [avatarUrl]);

  const dimensions =
    size === 'sm' ? 'h-7 w-7 text-xs' : size === 'lg' ? 'h-12 w-12 text-base' : 'h-8 w-8 text-xs';

  if (avatarUrl && !imgError) {
    return (
      <img
        src={avatarUrl}
        alt={fullName}
        onError={() => setImgError(true)}
        className={`${dimensions} shrink-0 rounded-full border border-slate-200 object-cover select-none dark:border-slate-700`}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`${dimensions} inline-flex shrink-0 items-center justify-center rounded-full border border-blue-600/20 bg-blue-600/10 font-semibold text-blue-700 select-none dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-400`}
    >
      {getInitials(fullName)}
    </span>
  );
}
