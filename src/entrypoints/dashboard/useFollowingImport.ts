import { useEffect, useRef, useState } from 'react';
import { t } from '../../lib/i18n';
import { importXFollowing, type XApiProgress, type XApiOutcome } from '../../lib/x-api-import';
import { importPixivFollowing, type PixivApiProgress } from '../../lib/pixiv-api-import';
import type { Platform } from '../../lib/accounts';
import { notify } from '../../lib/notify';
import { pinNotice } from '../../lib/pin-notice';

const outcomeText = {
  stopped: 'import.paused',
  end: 'import.complete',
  empty: 'import.empty',
  stalled: 'import.stalled',
  'rate-limit': 'import.limited',
  incomplete: 'import.incomplete',
} as const;

type Progress = XApiProgress | PixivApiProgress;
type Phase = 'idle' | 'manual' | 'running' | 'stopping' | 'failed' | 'incomplete' | XApiOutcome['reason'];

function progressText(phase: Phase, label: string, progress: Progress | null, error: string) {
  if (phase === 'idle' || phase === 'manual') return '';
  if (phase === 'failed') return error;
  if (phase === 'stopping') return t('import.pausing');
  if (phase !== 'running') return t(outcomeText[phase]);
  if (!progress) return t('import.connecting', label);
  if (progress.phase === 'fetching' || progress.waitUntil <= Date.now()) return t('import.importing');
  const time = new Date(progress.waitUntil).toLocaleTimeString();
  return progress.phase === 'rate-limit' ? t('import.rateLimited', label, time) : t('import.resuming', time);
}

export function useFollowingImport(sourceTabId: number | undefined) {
  const controller = useRef<AbortController | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState<Progress | null>(null);
  const [platform, setPlatform] = useState<Platform>('x');
  const [error, setError] = useState('');
  const running = phase === 'running' || phase === 'stopping';
  const completed = phase === 'end' || phase === 'incomplete';
  const status = progressText(phase, platform === 'x' ? 'X' : 'Pixiv', progress, error);
  useEffect(() => () => {
    controller.current?.abort();
    controller.current = null;
  }, []);

  async function start(target: Platform, mode: 'sync' | 'restart' = 'sync') {
    if (controller.current) return;
    const current = new AbortController();
    controller.current = current;
    setPlatform(target);
    setPhase('running');
    setProgress(null);
    const importer = target === 'x' ? importXFollowing : importPixivFollowing;
    try {
      const result = await importer(sourceTabId, current.signal, value => {
        if (controller.current === current) setProgress(value);
      }, mode);
      if (controller.current !== current) return;
      const outcome = result.reason !== 'end' ? result.reason
        : 'incomplete' in result.progress && result.progress.incomplete ? 'incomplete'
        : result.progress.count === 0 ? 'empty' : 'end';
      setPhase(outcome);
      void notify([t(outcomeText[outcome]), pinNotice(result.progress.pinIssue)].filter(Boolean).join(' '));
    } catch (reason) {
      if (controller.current !== current) return;
      const message = reason instanceof Error ? reason.message : t('import.interrupted');
      setError(message);
      setPhase('failed');
      void notify(message);
    } finally {
      if (controller.current === current) controller.current = null;
    }
  }
  function stop() {
    setPhase('stopping');
    controller.current?.abort();
  }
  function addedLinks() {
    setPhase('manual');
    setProgress(null);
  }
  return { phase, running, completed, progress, status, platform, start, stop, addedLinks };
}
