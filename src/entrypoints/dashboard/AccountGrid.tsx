import { t } from '../../lib/i18n';
import type { FollowedAccount } from '../../lib/accounts';
import Icon from './Icon';
import AccountAvatar from './AccountAvatar';

interface Props {
  accounts: FollowedAccount[];
  total: number;
  busy: boolean;
  ready: boolean;
  onRemove: (account: FollowedAccount) => void;
  onAdd: () => void;
}

export default function AccountGrid({ accounts, total, busy, ready, onRemove, onAdd }: Props) {
  return <div className="h-full" aria-busy={busy}>
    {accounts.length > 0 ? <ul className="m-0 grid list-none auto-rows-(--card-height) grid-cols-[repeat(auto-fill,minmax(min(100%,var(--card-width)),1fr))] content-start gap-(--grid-gap) p-0" aria-label={t('dashboard.saved')}>
      {accounts.map(account => {
        const label = account.displayName || (account.handle ? `@${account.handle}` : t('dashboard.user', account.platformUserId));
        const identity = account.handle ? `@${account.handle}` : `ID ${account.platformUserId}`;
        const platform = account.platform === 'x' ? 'X' : 'Pixiv';
        const fullLabel = `${label} · ${platform} · ${identity}`;
        const bio = account.bio?.trim();
        return <li className="interactive relative min-w-0 rounded-control bg-field focus-within:bg-hover hover:bg-hover" key={account.key}>
          <a className="grid h-full grid-cols-[48px_minmax(0,1fr)] items-start gap-2.5 rounded-[inherit] p-3 text-ink no-underline focus-visible:-outline-offset-2" href={account.profileUrl} target="_blank" rel="noreferrer" title={fullLabel} aria-label={t('dashboard.openProfile', fullLabel)}>
            <AccountAvatar account={account} label={label} />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="truncate pr-5 text-body leading-5 font-semibold">{label}</span>
              <span className="truncate text-[11px] leading-4 text-muted">{platform} · {identity}</span>
              <span className="line-clamp-2 pr-7 text-caption leading-[18px] wrap-anywhere text-muted" title={bio || undefined}>{bio || (typeof account.bio === 'string' ? t('dashboard.noBio') : t('dashboard.unknownBio'))}</span>
            </span>
          </a>
          <button className="interactive absolute top-1.5 right-1.5 flex size-7 items-center justify-center rounded-control border-0 bg-transparent p-0 text-muted enabled:hover:bg-tonal-hover enabled:hover:text-ink [&_svg]:size-4" disabled={busy || !ready} aria-label={t('dashboard.remove', fullLabel)} title={t('dashboard.remove', fullLabel)} onClick={() => onRemove(account)}><Icon name="close" /></button>
        </li>;
      })}
    </ul> : <div className="flex h-full flex-col items-center justify-center p-3 text-center">
      <span className="mb-4 grid size-12 place-items-center rounded-control bg-field [&_svg]:size-6"><Icon name={total ? 'search' : 'users'} /></span>
      <h2 className="m-0 text-[16px] font-medium">{!ready ? (busy ? t('dashboard.loading') : t('dashboard.loadFailed')) : total ? t('dashboard.noMatches') : t('dashboard.empty')}</h2>
      <p className="mt-2 mb-4 text-ui text-muted">{!ready ? t('dashboard.checkStatus') : total ? t('dashboard.refineSearch') : t('dashboard.importHint')}</p>
      {ready && !total && <button className="button primary" onClick={onAdd}>{t('dashboard.importFollowing')}</button>}
    </div>}
  </div>;
}
