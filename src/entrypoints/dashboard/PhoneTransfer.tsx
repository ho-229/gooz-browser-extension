import { useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { notify } from '../../lib/notify';
import { t } from '../../lib/i18n';
import {
  discoverPhones, findReceivers, normalizePhoneAddress, PairingRequired, PhoneConnection,
  type DiscoveredPhone, type PhonePair, type Receiver,
} from '../../lib/lan-transfer';
import { allowPhoneNetwork, requestDiscoveryAccess } from '../../lib/lan-permissions';
import { readAccounts } from '../../lib/storage';
import Icon from './Icon';

const PAIR_KEY = 'gooz:phone:v1';

async function readPair(): Promise<PhonePair | null> {
  const pair = (await browser.storage.local.get(PAIR_KEY))[PAIR_KEY] as PhonePair | undefined;
  if (!pair || typeof pair.deviceId !== 'string' || typeof pair.clientId !== 'string' || typeof pair.secret !== 'string') return null;
  try {
    if (atob(pair.secret).length !== 32) return null;
    return { ...pair, address: normalizePhoneAddress(pair.address) };
  } catch { return null; }
}

type Phase = 'search' | 'choose' | 'manual' | 'check' | 'ready' | 'sending' | 'done';

interface Props {
  access: Promise<string | null>;
  onClose: () => void;
  onSaved: () => void;
}

export default function PhoneTransfer({ access, onClose, onSaved }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [saved, setSaved] = useState<PhonePair | null>(null);
  const [phones, setPhones] = useState<DiscoveredPhone[]>([]);
  const [receiver, setReceiver] = useState<Receiver | null>(null);
  const [phase, setPhase] = useState<Phase>('search');
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  function begin(next: Phase) {
    controller.current?.abort();
    controller.current = new AbortController();
    setError('');
    setMessage('');
    setPhase(next);
    return controller.current.signal;
  }

  useEffect(() => {
    dialog.current?.showModal();
    void search(access, true);
    return () => controller.current?.abort();
  }, [access]);

  async function search(permission: Promise<string | null>, initial = false) {
    const signal = begin('search');
    setReceiver(null);
    setCode('');
    try {
      const [denied, pair] = await Promise.all([permission, readPair()]);
      if (signal.aborted) return;
      setSaved(pair);
      if (denied) throw new Error(denied);
      const found = initial ? await findReceivers(pair, signal) : await discoverPhones(pair?.address ?? '', signal);
      if (signal.aborted) return;
      if (!found.length) throw new Error(t('transfer.noneFound'));
      if (found.length === 1) {
        await select(found[0]!.address, pair);
      } else {
        setPhones(found);
        setPhase('choose');
      }
    } catch (reason) {
      if (signal.aborted) return;
      setError(reason instanceof Error ? reason.message : t('transfer.searchFailed'));
      setPhase('manual');
    }
  }

  async function select(input: string, pair: PhonePair | null, manual = false) {
    const signal = begin('check');
    setCode('');
    try {
      const target = normalizePhoneAddress(input);
      if (manual) {
        await allowPhoneNetwork(target);
        if (signal.aborted) return;
        pair = await readPair();
        if (signal.aborted) return;
        setSaved(pair);
      }
      const phone = await PhoneConnection.inspect(target, pair, signal);
      if (signal.aborted) return;
      setReceiver(phone);
      setPhase('ready');
    } catch (reason) {
      if (signal.aborted) return;
      setError(reason instanceof Error ? reason.message : t('transfer.unreachable'));
      setPhase('manual');
    }
  }

  async function send() {
    if (phase !== 'ready' || !receiver) return;
    if (receiver.needsCode && !/^\d{8}$/.test(code)) { setError(t('transfer.invalidCode')); return; }
    const signal = begin('sending');
    setMessage(t('transfer.connecting'));
    let delivered = false;
    try {
      const connection = await PhoneConnection.connect(receiver.address, saved, receiver.needsCode ? code : '', signal, receiver.deviceId);
      const store = await readAccounts();
      if (signal.aborted) return;
      setMessage(t('transfer.sending', store.accounts.length));
      const id = crypto.randomUUID();
      let receipt = await connection.send(store, id);
      delivered = true;
      // Only remember a new address or key after an authenticated receipt.
      await browser.storage.local.set({ [PAIR_KEY]: connection.pair });
      if (signal.aborted) return;
      setSaved(connection.pair);
      setReceiver({ ...receiver, needsCode: false });
      setCode('');
      const deadline = Date.now() + 10 * 60_000;
      while (receipt.status === 'pending') {
        setMessage(t('transfer.pending', receipt.added, receipt.updated));
        if (Date.now() > deadline) throw new Error(t('transfer.confirmationTimeout'));
        await new Promise<void>((resolve, reject) => {
          const cancel = () => { clearTimeout(timer); reject(new Error(t('transfer.stopped'))); };
          const timer = setTimeout(() => { signal.removeEventListener('abort', cancel); resolve(); }, 1500);
          signal.addEventListener('abort', cancel, { once: true });
          if (signal.aborted) cancel();
        });
        receipt = await connection.status(id);
      }
      if (signal.aborted) return;
      const done = receipt.status === 'saved';
      if (done) onSaved();
      const text = done ? t('transfer.saved', receipt.added, receipt.updated, receipt.total) : t('transfer.cancelled');
      setPhase(done ? 'done' : 'ready');
      setMessage(text);
      void notify(text);
    } catch (reason) {
      if (signal.aborted) return;
      // A receiver can be reset between discovery and sending. Never replay a submitted list.
      if (reason instanceof PairingRequired && !delivered) {
        await select(receiver.address, null);
        return;
      }
      if (receiver.needsCode && !delivered) setCode('');
      setPhase('ready');
      setMessage('');
      setError(reason instanceof Error && reason.message ? reason.message : t('transfer.failed'));
    }
  }

  async function forget() {
    try {
      await browser.storage.local.remove(PAIR_KEY);
      setSaved(null);
      setCode('');
      if (receiver) setReceiver({ ...receiver, needsCode: true });
      setError('');
      setMessage(t('transfer.forgotten'));
    } catch { setError(t('transfer.forgetFailed')); }
  }

  const busy = phase === 'sending';
  const looking = phase === 'search' || phase === 'check';
  return <dialog ref={dialog} className="modal p-6" aria-labelledby="phone-title" onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="modal-header">
      <h2 id="phone-title">{t('dashboard.sendToPhone')}</h2>
      <button className="icon-button" onClick={onClose} aria-label={t('transfer.closeDialog')}><Icon name="close" /></button>
    </div>
    {(looking || phase === 'manual') && <p className="text-ui leading-[1.65] text-muted">{t('transfer.instructions')}</p>}
    {looking && <p role="status" className="flex items-center gap-3 rounded-control bg-field p-4 text-ui">
      <span className="size-4 shrink-0 animate-spin rounded-full border-2 border-solid border-line border-t-ink motion-reduce:animate-none" aria-hidden="true" />
      {t(phase === 'search' ? 'transfer.searching' : 'transfer.connecting')}
    </p>}
    {phase === 'choose' && <>
      <p className="text-ui">{t('transfer.selectReceiver')}</p>
      <div className="grid gap-2" role="group" aria-label={t('transfer.results')}>
        {phones.map(phone => <button type="button" className="button secondary justify-start text-left wrap-anywhere whitespace-normal" key={phone.deviceId} onClick={() => void select(phone.address, saved)}>
          <Icon name="phone" />{phone.name} · {phone.address.replace(/^http:\/\//, '')}
        </button>)}
      </div>
    </>}
    {error && <p className="border-s-[3px] ps-2.5 text-ui font-medium" role="alert">{error}</p>}
    {phase === 'manual' && <form onSubmit={event => { event.preventDefault(); void select(address, saved, true); }}>
      <label className="block text-ui">{t('transfer.address')}
        <input className="transfer-input" autoFocus value={address} onChange={event => setAddress(event.target.value)} placeholder="192.168.1.20:47653" autoComplete="off" spellCheck={false} required />
      </label>
      <button className="button primary mt-3 w-full" disabled={!address.trim()}>{t('transfer.connect')}</button>
    </form>}
    {receiver && (phase === 'ready' || busy) && <div className="mt-4 flex items-center gap-3 rounded-control bg-field p-4">
      <Icon name="phone" />
      <div className="min-w-0 flex-1 wrap-anywhere">
        <strong className="block text-body font-semibold">{receiver.name}</strong>
        <span className="text-caption text-muted">{receiver.address.replace(/^http:\/\//, '')}</span>
      </div>
      {!receiver.needsCode && <span className="flex items-center gap-1 text-ui [&_svg]:size-4"><Icon name="check" />{t('transfer.paired')}</span>}
    </div>}
    {message && <p className="text-ui" role="status">{message}</p>}
    {phase === 'ready' && receiver && <form onSubmit={event => { event.preventDefault(); void send(); }}>
      {receiver.needsCode && <label className="mt-4 block text-ui">{t(saved?.deviceId === receiver.deviceId ? 'transfer.repair' : 'transfer.code')}
        <input className="transfer-input tracking-widest" autoFocus value={code} onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 8))} placeholder={t('transfer.codePlaceholder')} inputMode="numeric" autoComplete="one-time-code" required />
      </label>}
      <button className="button primary mt-4 w-full" disabled={receiver.needsCode && code.length !== 8}>{t(receiver.needsCode ? 'transfer.pairAndSend' : 'transfer.sendAll')}</button>
    </form>}
    {busy && <p className="text-caption text-muted">{t('transfer.closeHint')}</p>}
    {phase === 'done' ? <button className="button primary mt-2 w-full" onClick={onClose}>{t('transfer.close')}</button> : !busy && <div className="mt-3 flex flex-wrap items-center justify-center gap-1">
      {!looking && <button className="link-button" onClick={() => void search(requestDiscoveryAccess())}>{t('transfer.retrySearch')}</button>}
      {phase !== 'manual' && <button className="link-button" onClick={() => { begin('manual'); setReceiver(null); setCode(''); }}>{t('transfer.manual')}</button>}
      {saved && !looking && (!receiver || !receiver.needsCode) && <button className="link-button text-muted" onClick={() => void forget()}>{t('transfer.forget')}</button>}
    </div>}
  </dialog>;
}
