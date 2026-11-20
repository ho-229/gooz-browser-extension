import type { Platform } from './accounts';

/** Same optional image policy as Android's AvatarUrl; old records still render initials. */
export function avatarUrl(value: string | null | undefined, platform: Platform): string | null {
  if (!value || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash) return null;
    const allowed = platform === 'x' ? url.hostname === 'pbs.twimg.com' && url.pathname.startsWith('/profile_images/')
      : url.hostname === 'i.pximg.net';
    return allowed ? url.href : null;
  } catch { return null; }
}
