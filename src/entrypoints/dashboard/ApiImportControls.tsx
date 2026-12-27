import { t } from '../../lib/i18n';
import type { useFollowingImport } from './useFollowingImport';
import type { Platform } from '../../lib/accounts';

interface Props {
  api: ReturnType<typeof useFollowingImport>;
  platform: Platform | null;
  disabled: boolean;
  current: boolean;
}

export default function ApiImportControls({ api, platform, disabled, current }: Props) {
  const { phase, progress, running } = api;
  const paused = phase === 'stopped' || phase === 'stalled' || phase === 'rate-limit';
  return <>
    <div className="text-ui leading-[1.6] wrap-anywhere text-muted [&_p]:my-1" role="status" aria-live="polite" aria-atomic="true">
      {api.status && <p>{api.status}</p>}
      {progress && <p className="tabular-nums">{t('import.count', progress.count, progress.added)}</p>}
    </div>
    {running
      ? <button className="button primary mt-3 w-full" disabled={phase === 'stopping'} onClick={api.stop}>{phase === 'stopping' ? t('import.savingPause') : t('import.pause')}</button>
      : platform && <>
        <button className={`button mt-3 w-full whitespace-normal ${current ? 'primary' : 'secondary'}`} disabled={disabled} onClick={() => void api.start(platform)}>
          {api.completed ? t('pins.resync') : paused ? t('import.resume')
            : phase === 'failed' || phase === 'empty' ? t('import.retry') : t('import.start', platform === 'x' ? 'X' : 'Pixiv')}
        </button>
        {(paused || phase === 'failed') && <button className="link-button w-full" disabled={disabled} onClick={() => void api.start(platform, 'restart')}>{t('import.restart')}</button>}
      </>}
  </>;
}
