import { notify } from '../../lib/notify';
import { t, currentLanguage } from '../../lib/i18n';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { browser } from 'wxt/browser';
import { EMPTY_STORE, mergeAccounts, parseProfileLines, type AccountStore, type FollowedAccount } from '../../lib/accounts';
import { accountPage, GRID_CARD_HEIGHT, GRID_CARD_WIDTH, GRID_GAP } from '../../lib/grid-pagination';
import { ACCOUNTS_STORAGE_KEY, readAccounts, writeAccounts } from '../../lib/storage';
import { readSourceTabId } from '../../lib/launch';
import { accountExport } from '../../lib/account-export';
import { requestDiscoveryAccess } from '../../lib/lan-permissions';
import AccountGrid from './AccountGrid';
import ImportPanel from './ImportPanel';
import Icon from './Icon';
import PhoneTransfer from './PhoneTransfer';
import Settings from './Settings';
import { useLanguage } from './useLanguage';
import { useFollowingImport } from './useFollowingImport';
import { useGridPageSize } from './useGridPageSize';


export default function App() {
  const language = useLanguage();
  useEffect(() => { document.documentElement.lang = currentLanguage(); document.title = t('dashboard.title'); }, [language]);
  const [store, setStore] = useState<AccountStore>(EMPTY_STORE);
  const [query, setQuery] = useState('');
  const [platform, setPlatform] = useState('all');
  const [anchor, setAnchor] = useState(0);
  const { viewport, pageSize } = useGridPageSize();
  const [busy, setBusy] = useState(true);
  const [ready, setReady] = useState(false);
  const [importOpen, setImportOpen] = useState(true);
  const [lastExport, setLastExport] = useState<{ method: 'phone' | 'file'; store: AccountStore }>();
  const [phoneAccess, setPhoneAccess] = useState<Promise<string | null> | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const sourceTabId = useMemo(() => readSourceTabId(location.search), []);
  const api = useFollowingImport(sourceTabId);

  useEffect(() => {
    let active = true;
    const refresh = () => readAccounts().then(value => { if (active) { setStore(value); setReady(true); } });
    const onChange = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && ACCOUNTS_STORAGE_KEY in changes) void refresh().catch(reason => { if (active) void notify(errorText(reason)); });
    };
    browser.storage.onChanged.addListener(onChange);
    refresh()
      .catch(reason => { if (active) void notify(errorText(reason)); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; browser.storage.onChanged.removeListener(onChange); };
  }, []);

  async function run<T>(task: () => Promise<T>) {
    setBusy(true);
    try { return await task(); } catch (reason) { void notify(errorText(reason)); }
    finally { setBusy(false); }
  }

  async function save(incoming: FollowedAccount[], suffix = '') {
    const latest = await readAccounts();
    const accounts = mergeAccounts(latest.accounts, incoming);
    const next: AccountStore = { schemaVersion: 1, coverage: 'partial', accounts };
    await writeAccounts(next); setStore(next);
    void notify(t('accounts.added', accounts.length - latest.accounts.length, suffix));
  }

  function importLinks(draft: string) {
    return run(async () => {
      const result = parseProfileLines(draft);
      if (!result.accounts.length) throw new Error(t('accounts.invalidLinks'));
      await save(result.accounts, result.rejected.length ? t('accounts.unrecognizedLines', result.rejected.length) : '');
      api.addedLinks();
      return result.rejected.join('\n');
    });
  }

  function removeAccount(account: FollowedAccount) {
    void run(async () => {
      const latest = await readAccounts();
      const next = { ...latest, accounts: latest.accounts.filter(item => item.key !== account.key) };
      await writeAccounts(next); setStore(next); void notify(t('accounts.removed'));
    });
  }

  function exportAccounts() {
    const url = URL.createObjectURL(new Blob([accountExport(store)], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = `gooz-following-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setLastExport({ method: 'file', store });
    void notify(t('accounts.exported', store.accounts.length));
  }

  const filtered = useMemo(() => store.accounts.filter(account => {
    const matchesPlatform = platform === 'all' || account.platform === platform;
    const text = `${account.handle ?? ''} ${account.displayName ?? ''} ${account.bio ?? ''} ${account.platformUserId ?? ''} ${account.profileUrl}`.toLowerCase();
    return matchesPlatform && text.includes(query.trim().toLowerCase());
  }), [store.accounts, platform, query]);
  const disabled = busy || !ready || api.running;
  const empty = !store.accounts.length && (ready || busy);
  const { page, pages, offset, end } = accountPage(filtered.length, anchor, pageSize);
  const gridStyle = { '--card-width': `${GRID_CARD_WIDTH}px`, '--card-height': `${GRID_CARD_HEIGHT}px`, '--grid-gap': `${GRID_GAP}px` } as CSSProperties;

  // Keep a valid position after deleting the last account of the last page.
  useEffect(() => {
    if (anchor >= filtered.length) setAnchor(offset);
  }, [anchor, filtered.length, offset]);

  return <>
    <main className="flex min-h-0 flex-1 flex-col px-[clamp(24px,4vw,64px)] pt-6 pb-5 phone:px-3 phone:pt-2 phone:pb-3 short:pt-1 short:pb-2">
      <div className="mb-5 flex shrink-0 flex-wrap items-center justify-between gap-3 short:mb-2">
        <div className="flex items-center gap-3">
          <button className="icon-button bg-surface shadow-panel" aria-label={t('dashboard.settings')} title={t('dashboard.settings')} onClick={() => setSettingsOpen(true)}><Icon name="settings" /></button>
          <h1 className="m-0 text-[24px] leading-[1.4] font-semibold phone:text-[22px]">{t('dashboard.following')}</h1>
          <span className="text-ui text-muted tabular-nums">{t('dashboard.count', store.accounts.length)}</span>
        </div>
        {!empty && <button className="button secondary hidden compact:inline-flex" aria-expanded={importOpen} aria-controls="account-import" onClick={() => setImportOpen(!importOpen)}>
          <Icon name={importOpen ? 'users' : 'chevron-left'} />{importOpen ? t('dashboard.list') : api.running ? t('dashboard.importProgress') : t('workflow.title')}
        </button>}
      </div>
      <div data-import-open={empty || importOpen} data-empty={empty}
        className="group grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_344px] grid-rows-[minmax(0,1fr)] gap-4 data-[empty=true]:mx-auto data-[empty=true]:w-full data-[empty=true]:max-w-[472px] data-[empty=true]:grid-cols-1 compact:grid-cols-1 compact:gap-0">
        <section className="panel flex flex-1 flex-col group-data-[empty=true]:hidden compact:group-data-[import-open=true]:hidden" aria-label={t('dashboard.list')}>
          <div className="flex shrink-0 flex-wrap items-center gap-3 p-4 phone:gap-2 short:py-2">
            <label className="flex min-h-11 min-w-0 max-w-[480px] flex-[1_1_240px] items-center gap-2 rounded-control bg-field px-3 text-muted focus-within:outline-2 focus-within:outline-solid focus-within:outline-ink focus-within:outline-offset-2 phone:max-w-none phone:basis-full [&_svg]:size-4.5">
              <Icon name="search" />
              <span className="sr-only">{t('dashboard.search')}</span>
              <input className="min-h-10 w-full min-w-0 border-0 bg-transparent px-0 py-2 text-ui text-ink outline-none" type="search" placeholder={t('dashboard.search')} value={query} onChange={event => { setQuery(event.target.value); setAnchor(0); }} disabled={!ready} />
            </label>
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('dashboard.platform')}>{[{ value: 'all', label: t('dashboard.all') }, { value: 'x', label: 'X' }, { value: 'pixiv', label: 'Pixiv' }].map(item => <button key={item.value} className="chip" aria-pressed={platform === item.value} disabled={!ready} onClick={() => { setPlatform(item.value); setAnchor(0); }}>{platform === item.value && <Icon name="check" />}{item.label}</button>)}</div>
          </div>
          <div ref={viewport} className="mx-4 mb-4 min-h-(--card-height) flex-1" style={gridStyle}>
            <AccountGrid accounts={filtered.slice(offset, end)} busy={busy || api.running} ready={ready} onRemove={removeAccount} />
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-0 border-t border-solid border-line px-4 py-3 text-caption text-muted tabular-nums phone:justify-center phone:px-3 phone:py-2.5 short:py-2">
            <div className="flex flex-wrap gap-x-4 gap-y-1 phone:justify-center"><span role="status" aria-live="polite">{t('dashboard.range', filtered.length ? offset + 1 : 0, end, filtered.length)}</span><span className="phone:hidden">{t('dashboard.incomplete')}</span></div>
            <nav className="flex items-center gap-2" aria-label={t('dashboard.pagination')}>
              <button className="button secondary min-h-10 bg-transparent px-3 py-2" disabled={page === 0} onClick={() => setAnchor(offset - pageSize)}><Icon name="chevron-left" />{t('dashboard.previous')}</button>
              <span className="min-w-12 text-center">{page + 1} / {pages}</span>
              <button className="button secondary min-h-10 bg-transparent px-3 py-2" disabled={page + 1 >= pages} onClick={() => setAnchor(offset + pageSize)}>{t('dashboard.next')}<Icon name="chevron-right" /></button>
            </nav>
          </div>
        </section>
        <ImportPanel api={api} sourceTabId={sourceTabId} disabled={disabled} onImport={importLinks}
          count={store.accounts.length} exported={lastExport?.store === store ? lastExport.method : undefined}
          onSend={() => setPhoneAccess(requestDiscoveryAccess())} onExport={exportAccounts} />
      </div>
    </main>
    {phoneAccess && <PhoneTransfer access={phoneAccess} onSaved={() => setLastExport({ method: 'phone', store })} onClose={() => setPhoneAccess(null)} />}
    {settingsOpen && <Settings count={store.accounts.length} disabled={disabled} onExport={exportAccounts} onClose={() => setSettingsOpen(false)} />}
  </>;
}

function errorText(reason: unknown): string {
  return reason instanceof Error ? reason.message : t('dashboard.failed');
}
