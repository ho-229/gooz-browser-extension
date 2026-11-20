import { notify } from '../../lib/notify';
import { t } from '../../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { discoverPhones, normalizePhoneAddress, PhoneConnection, type DiscoveredPhone, type PhonePair } from '../../lib/lan-transfer';
import { allowPhoneNetwork } from '../../lib/lan-permissions';
import { readAccounts } from '../../lib/storage';

const PAIR_KEY = 'gooz:phone:v1';

export default function PhoneTransfer({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const controller = useRef<AbortController | null>(null);
  const discovery = useRef<AbortController | null>(null);
  const [saved, setSaved] = useState<PhonePair | null>(null);
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState({ text: '', error: false });
  function setMessage(text: string) { setFeedback({ text, error: false }); }
  function showError(text: string) { setFeedback({ text, error: true }); }
  function finish(text: string) { setMessage(text); void notify(text); }
  const [searching, setSearching] = useState(false);
  const [phones, setPhones] = useState<DiscoveredPhone[]>([]);
  useEffect(() => {
    dialog.current?.showModal();
    let active = true;
    browser.storage.local.get(PAIR_KEY).then(data => {
      const pair = data[PAIR_KEY] as PhonePair | undefined;
      if (active && pair && typeof pair.address === 'string' && typeof pair.deviceId === 'string' && typeof pair.clientId === 'string' && typeof pair.secret === 'string') { setSaved(pair); setAddress(pair.address.replace(/^http:\/\//, '')); }
    }).catch(() => { if (active) showError(t('transfer.pairReadFailed')); }).finally(() => { if (active) setReady(true); });
    return () => { active = false; controller.current?.abort(); discovery.current?.abort(); };
  }, []);

  async function send() {
    if (busy || searching) return;
    let target: string;
    try { target = normalizePhoneAddress(address); } catch (reason) { showError(reason instanceof Error ? reason.message : t('transfer.invalidAddress')); return; }
    if ((!saved || code.trim()) && !/^\d{8}$/.test(code.replace(/\s/g, ''))) {
      showError(t('transfer.invalidCode')); return;
    }
    const abort = new AbortController(); controller.current = abort; setBusy(true);
    setMessage(t('transfer.connecting'));
    try {
      // This call stays directly in the click gesture. The optional declaration grants nothing until accepted.
      await allowPhoneNetwork(target);
      if (abort.signal.aborted) return;
      const connection = await PhoneConnection.connect(target, saved, code, abort.signal);
      const store = await readAccounts();
      setMessage(t('transfer.sending', store.accounts.length));
      const id = crypto.randomUUID();
      let receipt = await connection.send(store, id);
      // Save only after an authenticated round trip with this phone.
      await browser.storage.local.set({ [PAIR_KEY]: connection.pair });
      setSaved(connection.pair); setCode('');
      const deadline = Date.now() + 10 * 60_000;
      while (receipt.status === 'pending') {
        setMessage(t('transfer.pending', receipt.added, receipt.updated));
        if (Date.now() > deadline) throw new Error(t('transfer.confirmationTimeout'));
        await new Promise<void>((resolve, reject) => {
          const cancel = () => { clearTimeout(timer); reject(new Error(t('transfer.stopped'))); };
          const timer = setTimeout(() => { abort.signal.removeEventListener('abort', cancel); resolve(); }, 1500);
          abort.signal.addEventListener('abort', cancel, { once: true });
          if (abort.signal.aborted) cancel();
        });
        receipt = await connection.status(id);
      }
      finish(receipt.status === 'saved' ? t('transfer.saved', receipt.added, receipt.updated, receipt.total) : t('transfer.cancelled'));
    } catch (reason) {
      if (!abort.signal.aborted) showError(reason instanceof Error && reason.message ? reason.message : t('transfer.failed'));
    } finally { if (!abort.signal.aborted) { setBusy(false); controller.current = null; } }
  }
  async function findPhone() {
    if (busy || searching) return;
    setMessage(t('transfer.searching')); setPhones([]);
    let hint = '';
    try { hint = normalizePhoneAddress(address.trim() || saved?.address || ''); } catch { /* An incomplete manual address should not prevent discovery. */ }
    const abort = new AbortController(); discovery.current = abort; setSearching(true);
    try {
      await allowPhoneNetwork();
      if (abort.signal.aborted) return;
      const found = await discoverPhones(hint, abort.signal, phone => {
        if (!abort.signal.aborted) setPhones(current => [...current, phone]);
      });
      if (abort.signal.aborted) return;
      const selected = found.find(phone => phone.deviceId === saved?.deviceId) ?? (found.length === 1 ? found[0] : undefined);
      if (selected) { setAddress(selected.address.replace(/^http:\/\//, '')); setMessage(t('transfer.found', selected.name, selected.deviceId === saved?.deviceId ? t('transfer.ready') : t('transfer.enterCode'))); }
      else if (found.length) setMessage(t('transfer.selectReceiver'));
      else showError(t('transfer.noneFound'));
    } catch (reason) {
      if (!abort.signal.aborted) showError(reason instanceof Error && reason.message ? reason.message : t('transfer.searchFailed'));
    }
    finally { if (discovery.current === abort) { discovery.current = null; setSearching(false); } }
  }
  function stopSearch() { discovery.current?.abort(); setMessage(t('transfer.searchStopped')); }
  async function forget() {
    try { await browser.storage.local.remove(PAIR_KEY); setSaved(null); setCode(''); finish(t('transfer.forgotten')); }
    catch { showError(t('transfer.forgetFailed')); }
  }
  return <dialog ref={dialog} className="modal p-6" aria-labelledby="phone-title" onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="modal-header">
      <h2 id="phone-title">{t('dashboard.sendToPhone')}</h2>
      <button className="link-button" onClick={onClose} aria-label={t('transfer.closeDialog')}>{t('transfer.close')}</button>
    </div>
    <p className="text-ui text-muted">{t('transfer.instructions')}</p>
    <form noValidate onSubmit={event => { event.preventDefault(); void send(); }}>
      <div className="mt-4 mb-2 flex items-end gap-2 [@media(max-width:400px)]:flex-wrap">
        <label className="block min-w-0 flex-1 text-ui [@media(max-width:400px)]:basis-full">{t('transfer.address')}
          <input className="transfer-input" autoFocus value={address} onChange={event => setAddress(event.target.value)} placeholder={t('transfer.addressPlaceholder')} autoComplete="off" spellCheck={false} disabled={!ready || busy || searching} required />
        </label>
        <button type="button" className="button secondary" onClick={() => searching ? stopSearch() : void findPhone()} disabled={!ready || busy}>{searching ? t('transfer.stopSearch') : t('transfer.find')}</button>
      </div>
      <p className="text-caption text-muted">{t('transfer.permissionHint')}</p>
      {phones.length > 1 && <div className="flex flex-col items-stretch gap-2" aria-label={t('transfer.results')}>{phones.map(phone => <button type="button" className="button secondary text-left wrap-anywhere whitespace-normal" key={phone.deviceId} disabled={busy} onClick={() => { discovery.current?.abort(); setAddress(phone.address.replace(/^http:\/\//, '')); setMessage(t('transfer.selected', phone.name)); }}>{phone.name} · {phone.address.replace(/^http:\/\//, '')}</button>)}</div>}
      <label className="my-4 block text-ui">{saved ? t('transfer.optionalCode') : t('transfer.code')}
        <input className="transfer-input" value={code} onChange={event => setCode(event.target.value)} placeholder={t('transfer.codePlaceholder')} inputMode="numeric" autoComplete="off" maxLength={12} disabled={!ready || busy} required={!saved} />
      </label>
      {saved && <p className="text-caption text-muted">{t('transfer.remembered')}</p>}
      {feedback.text && <p className={feedback.error ? 'text-ui text-ink border-s-[3px] ps-2.5 font-medium' : 'text-ui text-ink'}
        role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
      <div className="mt-5 flex flex-wrap items-center justify-end gap-3 [&_button]:flex-1">{saved && <button type="button" className="button secondary" onClick={() => void forget()} disabled={busy || searching}>{t('transfer.forget')}</button>}<button className="button primary" type="submit" disabled={!ready || busy || searching}>{busy ? t('transfer.busy') : t('transfer.sendAll')}</button></div>
    </form>
    {busy && <p className="text-caption text-muted">{t('transfer.closeHint')}</p>}
  </dialog>;
}
