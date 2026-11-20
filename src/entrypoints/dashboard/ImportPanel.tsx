import { t } from '../../lib/i18n';
import { useEffect, useState, type RefObject } from 'react';
import { getImportSource } from '../../lib/source-tab';
import { importPlatform, type Platform } from '../../lib/accounts';
import Icon from './Icon';
import type { useFollowingImport } from './useFollowingImport';
import ApiImportControls from './ApiImportControls';

interface Props {
  headingRef: RefObject<HTMLHeadingElement | null>;
  api: ReturnType<typeof useFollowingImport>;
  sourceTabId: number | undefined;
  draft: string;
  disabled: boolean;
  onDraft: (value: string) => void;
  onImport: () => void;
}

export default function ImportPanel(props: Props) {
  const [source, setSource] = useState('');
  const [connected, setConnected] = useState<Platform | null>(null);
  const platform = props.api.running ? props.api.platform : connected;
  const label = platform === 'x' ? 'X' : 'Pixiv';
  useEffect(() => {
    let cancelled = false;
    const refresh = () => getImportSource(props.sourceTabId).then(tab => {
      if (!cancelled && tab.url) {
        const url = new URL(tab.url);
        setSource(url.hostname + url.pathname);
        setConnected(importPlatform(tab.url));
      }
    }).catch(() => { if (!cancelled) { setSource(''); setConnected(null); } });
    void refresh();
    window.addEventListener('focus', refresh);
    return () => { cancelled = true; window.removeEventListener('focus', refresh); };
  }, [props.sourceTabId]);

  return <aside id="account-import" className="panel max-h-full self-start overflow-y-auto p-5 text-ink [scrollbar-width:thin] compact:hidden compact:group-data-[import-open=true]:block" aria-labelledby="import-heading">
    <h2 ref={props.headingRef} tabIndex={-1} id="import-heading" className="mt-0 mb-5 text-[18px] font-semibold">{t('dashboard.importFollowing')}</h2>
    <section className="min-w-0" aria-labelledby="api-heading">
      <h3 className="m-0 text-body font-medium" id="api-heading">{t('import.website')}</h3>
      <div className="my-3 grid grid-cols-2 gap-2"><a className="button secondary px-2.5 text-center whitespace-normal" href="https://x.com/home" target="_blank" rel="noreferrer">{t('import.openX')}<Icon name="external-link" /></a><a className="button secondary px-2.5 text-center whitespace-normal" href="https://www.pixiv.net/" target="_blank" rel="noreferrer">{t('import.openPixiv')}<Icon name="external-link" /></a></div>
      <p className="my-2 text-caption leading-[1.6] text-muted">{t('import.profileHint')}</p>
      {platform ? <>
        <div className="mt-2 mb-3"><p className="my-1 flex items-center gap-1.5 text-ui leading-[1.6] text-muted [&_svg]:size-3.5"><Icon name="check" />{connected === platform ? t('import.connected', label) : t('import.disconnected')}</p>{connected === platform && <p className="my-1 text-caption leading-[1.6] wrap-anywhere text-muted">{source}</p>}</div>
        <ApiImportControls api={props.api} platform={platform} disabled={props.disabled} />
      </> : <>
        <ol className="my-3 pl-5 text-ui leading-[1.6] text-muted [&_li+li]:mt-1"><li>{t('import.signIn')}</li><li>{t('import.connectHint')}</li></ol>
        <p className="my-2 flex items-center gap-2 rounded-control bg-field p-3 text-ui leading-[1.6] text-muted"><Icon name="users" />{t('import.waiting')}</p>
      </>}
    </section>
    <section className="mt-4 min-w-0 border-0 border-t border-solid border-line pt-4" aria-labelledby="manual-heading">
      <h3 className="m-0 text-body font-medium" id="manual-heading"><label htmlFor="profile-links">{t('import.links')}</label></h3>
      <p className="my-2 text-ui leading-[1.6] text-muted" id="links-help">{t('import.linksHint')}</p>
      <textarea className="my-3 block max-h-[280px] min-h-[88px] w-full resize-y rounded-control border border-line bg-field p-3 text-ui leading-[1.6] text-ink" id="profile-links" aria-describedby="links-help" rows={3} value={props.draft} onChange={event => props.onDraft(event.target.value)} placeholder={'https://x.com/username\nhttps://www.pixiv.net/users/12345'} spellCheck={false} disabled={props.disabled} />
      <button className="button secondary" disabled={props.disabled || !props.draft.trim()} onClick={props.onImport}>{t('import.addLinks')}</button>
    </section>
  </aside>;
}
