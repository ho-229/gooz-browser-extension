import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { browser } from 'wxt/browser';
import { t } from '../../lib/i18n';
import { getImportSource } from '../../lib/source-tab';
import { importPlatform, parseProfileLines, type FollowedAccount, type Platform } from '../../lib/accounts';
import { pendingProfiles, type ProfileRequest } from '../../lib/profile-import';
import Icon from './Icon';
import type { useFollowingImport } from './useFollowingImport';
import ApiImportControls from './ApiImportControls';

interface LinkProps {
  disabled: boolean;
  accounts: FollowedAccount[];
  onImport: (request: ProfileRequest) => Promise<{ rejected: string; notice: string } | undefined>;
}

interface Props extends LinkProps {
  api: ReturnType<typeof useFollowingImport>;
  sourceTabId: number | undefined;
  exported?: 'phone' | 'file';
  onSend: () => void;
  onExport: () => void;
}

function useSource(tabId: number | undefined) {
  const [connected, setConnected] = useState<Platform | null>(null);
  useEffect(() => {
    if (!tabId) return;
    let active = true;
    const refresh = async () => {
      const tab = await getImportSource(tabId).catch(() => null);
      if (active) setConnected(tab?.url ? importPlatform(tab.url) : null);
    };
    const changed = (id: number) => { if (id === tabId) void refresh(); };
    void refresh();
    window.addEventListener('focus', refresh);
    browser.tabs.onRemoved.addListener(changed);
    browser.tabs.onUpdated.addListener(changed);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
      browser.tabs.onRemoved.removeListener(changed);
      browser.tabs.onUpdated.removeListener(changed);
    };
  }, [tabId]);
  return connected;
}

function Step({ number, title, current, done, children }: {
  number: number; title: string; current: boolean; done: boolean; children: ReactNode;
}) {
  return <li className="relative flex gap-3 pb-6 last:pb-0" aria-current={current ? 'step' : undefined}>
    {number < 3 && <span className="absolute top-8 bottom-1 left-[13.5px] w-px bg-line" aria-hidden="true" />}
    <span aria-hidden="true" className={`grid size-7 shrink-0 place-items-center rounded-full text-ui font-semibold [&_svg]:size-4 ${current ? 'bg-ink text-surface' : done ? 'bg-tonal text-ink' : 'bg-field text-muted'}`}>
      {done ? <Icon name="check" /> : number}
    </span>
    <div className="min-w-0 flex-1">
      <h3 className="m-0 flex min-h-7 items-center text-[15px] font-semibold">
        {done && <span className="sr-only">{t('workflow.done')} </span>}{title}
      </h3>
      {children}
    </div>
  </li>;
}

const sites = [
  { platform: 'x', name: 'X', url: 'https://x.com/home', label: 'import.openX' },
  { platform: 'pixiv', name: 'Pixiv', url: 'https://www.pixiv.net/', label: 'import.openPixiv' },
] as const;

function ManualLinks({ accounts, connected, disabled, onImport }: LinkProps & { connected: Platform | null }) {
  const links = useRef<HTMLDetailsElement>(null);
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState('');
  const [reading, setReading] = useState<AbortController>();
  const pending = useMemo(() => sites.map(site => ({ ...site, count: pendingProfiles(accounts, site.platform).length }))
    .filter(site => site.count), [accounts]);
  const matches = useMemo(() => connected && parseProfileLines(draft).accounts.some(a => a.platform === connected), [draft, connected]);
  async function add(input?: string) {
    const controller = new AbortController();
    setReading(controller);
    setNotice('');
    const result = await onImport({ draft: input, platform: connected, signal: controller.signal,
      report: (done, total) => setNotice(t('profiles.reading', done, total)) });
    setReading(undefined);
    setNotice(result?.notice ?? '');
    if (!result || input === undefined) return;
    setDraft(result.rejected);
    if (!result.rejected && links.current) {
      links.current.open = false;
      links.current.querySelector('summary')?.focus();
    }
  }
  return <>
    <details ref={links} className="disclosure">
      <summary>{t('import.links')}<Icon name="chevron-right" /></summary>
      <p className="step-note" id="links-help">{t('import.linksHint')}</p>
      <textarea className="my-2 block max-h-[280px] min-h-[88px] w-full resize-y rounded-control border border-line bg-field p-3 text-ui leading-[1.6] text-ink"
        aria-label={t('import.links')} aria-describedby="links-help" rows={3} value={draft} onChange={event => setDraft(event.target.value)}
        placeholder={'https://x.com/username\nhttps://www.pixiv.net/users/12345'} spellCheck={false} disabled={disabled} />
      <button className="button secondary w-full whitespace-normal" disabled={disabled || !draft.trim()} onClick={() => void add(draft)}>
        {matches ? t('profiles.add', connected === 'x' ? 'X' : 'Pixiv') : t('import.addLinks')}
      </button>
    </details>
    {notice && <p className="step-note" role="status">{notice}</p>}
    {reading ? <button className="link-button w-full" onClick={() => reading.abort()}>{t('import.pause')}</button>
      : pending.map(site => connected === site.platform
        ? <button className="button secondary mt-2 w-full whitespace-normal" key={site.platform} disabled={disabled} onClick={() => void add()}>{t('profiles.complete', site.name, site.count)}</button>
        : <p className="step-note" key={site.platform}>{t('profiles.pending', site.name, site.count)}</p>)}
  </>;
}

export default function ImportPanel(props: Props) {
  const { api, accounts, disabled, exported } = props;
  const count = accounts.length;
  const connected = useSource(props.sourceTabId);
  const platform = api.running ? api.platform : connected;
  const label = platform === 'x' ? 'X' : 'Pixiv';
  const saved = count > 0 && (api.completed || api.phase === 'manual' || (api.phase === 'idle' && (!platform || !!exported)));
  const current = saved ? (exported ? null : 3) : platform ? 2 : 1;

  return <aside id="account-import" className="panel max-h-full self-start overflow-y-auto p-5 text-ink [scrollbar-width:thin] group-data-[empty=true]:p-6 compact:hidden compact:group-data-[import-open=true]:block phone:p-4" aria-labelledby="import-heading">
    <h2 id="import-heading" className="mt-0 mb-5 text-[18px] font-semibold">{t('workflow.title')}</h2>
    <ol className="m-0 list-none p-0">
      <Step number={1} title={t('workflow.connect')} current={current === 1} done={!!connected}>
        <div className="my-2 grid grid-cols-2 gap-2">
          {sites.map(site => connected === site.platform
            ? <span key={site.platform} className="button bg-field px-2 text-center whitespace-normal"><Icon name="check" />{t('import.connected', site.name)}</span>
            : <a key={site.platform} className="button secondary px-2 text-center whitespace-normal" href={site.url} target="_blank" rel="noreferrer">{t(site.label)}<Icon name="external-link" /></a>)}
        </div>
        <p className="step-note">{api.running ? (connected ? t('workflow.keepOpen', label) : t('import.disconnected'))
          : connected ? t('workflow.switch', connected === 'x' ? 'Pixiv' : 'X') : t(saved ? 'workflow.reconnect' : 'import.connectHint')}</p>
      </Step>
      <Step number={2} title={t('dashboard.importFollowing')} current={current === 2} done={saved}>
        {!platform && !count && !api.status && <p className="step-note">{t('workflow.waiting')}</p>}
        {saved && !api.status && <p className="step-note">{t('workflow.saved', count)}</p>}
        <ApiImportControls api={api} platform={platform} disabled={disabled} current={current === 2} />
        <ManualLinks disabled={disabled} connected={connected} accounts={accounts} onImport={props.onImport} />
      </Step>
      <Step number={3} title={t('workflow.export')} current={current === 3} done={!!exported && !api.running}>
        <p role="status" className="step-note">{api.running ? t('workflow.afterImport')
          : exported === 'phone' ? t('workflow.sent') : exported === 'file' ? t('workflow.download')
          : count ? t('workflow.exportAll', count) : t('workflow.exportHint')}</p>
        {count > 0 && !api.running && <div className="mt-3 grid gap-1">
          <button className={`button whitespace-normal ${current === 3 ? 'primary' : 'secondary'}`} disabled={disabled} onClick={props.onSend}><Icon name="phone" />{t('dashboard.sendToPhone')}</button>
          <button className="link-button flex items-center justify-center gap-2 [&_svg]:size-4" disabled={disabled} onClick={props.onExport}><Icon name="download" />{t('workflow.json')}</button>
        </div>}
      </Step>
    </ol>
  </aside>;
}
