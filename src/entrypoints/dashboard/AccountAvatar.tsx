import { useState } from 'react';
import type { FollowedAccount } from '../../lib/accounts';
import { avatarUrl } from '../../lib/avatar';

export default function AccountAvatar({ account, label }: { account: FollowedAccount; label: string }) {
  const url = avatarUrl(account.avatarUrl, account.platform);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const initial = Array.from(label.trim().replace(/^@/, ''))[0] || '?';
  return <span className="relative grid size-12 place-items-center overflow-hidden rounded-control bg-tonal text-[24px] font-medium text-muted" aria-hidden="true">
    <span>{initial}</span>
    {url && url !== failedUrl && <img className="absolute inset-0 size-full object-cover" src={url} alt="" width="48" height="48" loading="lazy" decoding="async"
      referrerPolicy="no-referrer" onError={() => setFailedUrl(url)} />}
  </span>;
}
