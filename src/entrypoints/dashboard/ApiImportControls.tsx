import { t } from '../../lib/i18n';
import type { useFollowingImport } from './useFollowingImport';
import type { Platform } from '../../lib/accounts';
interface Props { api: ReturnType<typeof useFollowingImport>; platform: Platform; disabled: boolean }
export default function ApiImportControls({ api, platform, disabled }: Props) {
  const current = api.platform === platform;
  return <div className="w-full">
    {api.running
      ? <button className="button primary w-full" disabled={api.stopping} onClick={api.stop}>{api.stopping ? t('import.savingPause') : t('import.pause')}</button>
      : <button className="button primary w-full" disabled={disabled} onClick={() => void api.start(platform)}>{t('import.startResume')}</button>}
    <div className="text-ui leading-[1.6] text-ink [&_p]:my-2 [&_p:first-child]:font-medium" role="status" aria-live="polite" aria-atomic="true">
      {current && api.progress && <p>{t('import.count', api.progress.count, api.progress.added)}</p>}
      {current && api.status && <p>{api.status}</p>}
    </div>
    {!api.running && <button className="link-button mt-1 block" disabled={disabled} onClick={() => void api.start(platform, true)}>{t('pins.resync')}</button>}
  </div>;
}
