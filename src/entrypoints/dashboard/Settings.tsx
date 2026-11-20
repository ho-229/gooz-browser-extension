import { t, setLanguage, type LanguagePreference } from '../../lib/i18n';
import { useEffect, useRef } from 'react';
import Icon from './Icon';
import { useLanguage } from './useLanguage';

export default function Settings({ count, disabled, onExport, onClose }: {
  count: number; disabled: boolean; onExport: () => void; onClose: () => void;
}) {
  const language = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="modal p-5" aria-labelledby="settings-title"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="modal-header"><h2 id="settings-title">{t('dashboard.settings')}</h2>
      <button className="icon-button" onClick={onClose} aria-label={t('settings.close')} autoFocus><Icon name="close" /></button>
    </div>
    <section className="settings-section"><h3 id="settings-language">{t('settings.language')}</h3><div className="flex flex-wrap gap-2" role="group" aria-labelledby="settings-language">{([['system', t('settings.browserDefault')], ['en', 'English'], ['zh', '中文'], ['ja', '日本語']] as const).map(([value, label]) => <button key={value} className="chip" aria-pressed={language === value} disabled={disabled} onClick={() => setLanguage(value as LanguagePreference)}>{language === value && <Icon name="check" />}{label}</button>)}</div></section>
    <section className="settings-section" aria-labelledby="settings-data"><h3 id="settings-data">{t('settings.data')}</h3>
      <p>{t('settings.storageHint')}</p>
      <button className="interactive flex w-full items-center gap-3 rounded-control border-0 bg-field p-3 text-left text-ink enabled:hover:bg-hover" onClick={() => { onExport(); onClose(); }} disabled={disabled || !count}>
        <Icon name="download" /><span className="min-w-0 flex-1"><strong className="block text-body font-semibold">{t('settings.export')}</strong><small className="mt-1 block leading-normal text-muted">{t('settings.exportHint', count)}</small></span><Icon name="chevron-right" />
      </button>
    </section>
    <section className="settings-section" aria-labelledby="settings-profile"><h3 id="settings-profile">{t('settings.profileUpdates')}</h3>
      <p>{t('settings.refreshHint')}</p>
      <p>{t('settings.deduplication')}</p>
    </section>
  </dialog>;
}
