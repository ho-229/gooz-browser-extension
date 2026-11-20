import type { MessageKey } from '../../lib/messages';
import { t } from '../../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { importXFollowing, type XApiProgress, type XApiOutcome } from '../../lib/x-api-import';
import { importPixivFollowing, type PixivApiProgress } from '../../lib/pixiv-api-import';
import type { Platform } from '../../lib/accounts';
import { useLanguage } from './useLanguage';
import { notify } from '../../lib/notify';
import { pinNotice } from '../../lib/pin-notice';

const outcomeText: Record<XApiOutcome['reason'], MessageKey> = {
  stopped: 'import.paused',
  end: 'import.complete',
  empty: 'import.empty',
  stalled: 'import.stalled',
  'rate-limit': 'import.limited',
};

export function useFollowingImport(sourceTabId: number | undefined) {
  const language = useLanguage();
  const controller = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [progress, setProgress] = useState<(XApiProgress & Partial<Pick<PixivApiProgress, 'scope' | 'incomplete'>>) | null>(null);
  const [platform, setPlatform] = useState<Platform>('x');
  const [status, setStatus] = useState('');
  useEffect(() => { setStatus(''); }, [language]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; controller.current?.abort(); };
  }, []);
  async function start(target: Platform, restart = false) {
    if (controller.current) return;
    const current = new AbortController(); controller.current = current;
    const label = target === 'x' ? 'X' : 'Pixiv';
    setPlatform(target); setRunning(true); setStopping(false); setProgress(null); setStatus(t('import.connecting', label));
    try {
      const importer = target === 'x' ? importXFollowing : importPixivFollowing;
      const result = await importer(sourceTabId, current.signal, value => {
        if (!mounted.current) return;
        setProgress(value);
        if (current.signal.aborted) return;
        const time = new Date(value.waitUntil).toLocaleTimeString();
        setStatus(value.phase === 'fetching' ? t('import.importing')
          : value.phase === 'rate-limit' ? t('import.rateLimited', label, time)
          : value.waitUntil > Date.now() ? t('import.resuming', time) : t('import.importing'));
      }, restart);
      const outcome = target === 'pixiv' && result.reason === 'end'
        ? ('incomplete' in result.progress && result.progress.incomplete
          ? t('import.incomplete')
          : t('import.complete'))
        : t(outcomeText[result.reason]);
      if (mounted.current) setStatus(outcome);
      void notify([outcome, pinNotice(result.progress.pinIssue)].filter(Boolean).join(' '));
    } catch (error) {
      const message = error instanceof Error ? error.message : t('import.interrupted');
      if (mounted.current) setStatus(t('import.paused'));
      void notify(message);
    } finally {
      controller.current = null;
      if (mounted.current) { setRunning(false); setStopping(false); }
    }
  }
  function stop() {
    setStopping(true); setStatus(t('import.pausing')); controller.current?.abort();
  }
  return { running, stopping, progress, status, platform, start, stop };
}
