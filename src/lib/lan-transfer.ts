import { t } from './i18n';
import type { AccountStore } from './accounts';
import { accountPayload } from './account-export';
import { waitUntil } from './wait';

export interface PhonePair { address: string; deviceId: string; clientId: string; secret: string }
interface Hello { protocol: number; deviceId: string; sessionId: string; salt: string; service?: string; deviceName?: string; pairCheck?: boolean }
export interface DiscoveredPhone { address: string; deviceId: string; name: string }
export interface Receiver extends DiscoveredPhone { needsCode: boolean }
export class PairingRequired extends Error {
  constructor() { super(t('transfer.firstPair')); }
}
export interface TransferReceipt { transferId: string; status: 'pending' | 'saved' | 'cancelled'; received?: number; added: number; updated: number; total: number }
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const MAX_BYTES = 32 * 1024 * 1024;

export function normalizePhoneAddress(input: string): string {
  const text = input.trim();
  const match = /^(?:http:\/\/)?(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{1,5}))?\/?$/.exec(text);
  if (!match) throw new Error(t('transfer.addressExample'));
  const parts = match[1]!.split('.').map(Number);
  if (parts.some((part, i) => part > 255 || String(part) !== match[1]!.split('.')[i])) throw new Error(t('transfer.invalidAddress'));
  const [a, b] = parts;
  if (!(a === 10 || (a === 172 && b! >= 16 && b! <= 31) || (a === 192 && b === 168) || (a === 127 && parts.slice(1).join('.') === '0.0.1'))) {
    throw new Error(t('transfer.localAddress'));
  }
  const port = Number(match[2] ?? 47653);
  if (port < 1024 || port > 65535) throw new Error(t('transfer.invalidPort'));
  return `http://${parts.join('.')}:${port}`;
}

/** Bounded discovery: one gooz port on six common /24s plus the supplied address's /24. */
export function phoneDiscoveryTargets(hint = ''): string[] {
  const targets = new Set<string>();
  const prefixes = new Set<string>();
  if (hint.trim()) {
    const url = new URL(normalizePhoneAddress(hint));
    targets.add(url.origin);
    if (url.hostname !== '127.0.0.1') prefixes.add(url.hostname.split('.').slice(0, 3).join('.'));
  }
  ['192.168.0', '192.168.1', '192.168.31', '192.168.43', '192.168.137', '10.0.0'].forEach(prefix => prefixes.add(prefix));
  for (const prefix of prefixes) {
    for (let host = 1; host < 255; host++) targets.add(`http://${prefix}.${host}:47653`);
  }
  return [...targets];
}

export async function discoverPhones(hint: string, signal: AbortSignal, preferHint = true): Promise<DiscoveredPhone[]> {
  const saved = hint ? normalizePhoneAddress(hint) : '';
  const stop = new AbortController();
  const bounded = AbortSignal.any([signal, stop.signal]);
  const deadline = setTimeout(() => stop.abort(), 60_000);
  let settle: ReturnType<typeof setTimeout> | undefined;
  const found = new Map<string, DiscoveredPhone>();
  async function probe(address: string) {
    const timeout = AbortSignal.timeout(address === saved ? 900 : 400);
    const result = await identify(address, AbortSignal.any([bounded, timeout])).catch(() => null);
    if (!result || bounded.aborted) return;
    const { phone } = result;
    if (!found.has(phone.deviceId)) found.set(phone.deviceId, phone);
    if (address === saved && preferHint) stop.abort();
    // On an explicit search, allow other devices time to answer alongside the saved phone.
    else settle ??= setTimeout(() => stop.abort(), preferHint ? 300 : 1500);
  }

  // Keep one slot for the last phone, even if the user opens Receive after starting discovery.
  async function watchSaved() {
    while (saved && !bounded.aborted && !found.size) {
      const next = Date.now() + 1000;
      await probe(saved);
      await waitUntil(next, bounded);
    }
  }

  async function searchNetwork() {
    if (saved && preferHint) await waitUntil(Date.now() + 2500, bounded);
    if (bounded.aborted) return;
    const targets = phoneDiscoveryTargets(saved).filter(address => address !== saved);
    while (!bounded.aborted && !found.size) {
      const nextRound = Date.now() + 10_000;
      let next = 0;
      await Promise.all(Array.from({ length: saved ? 23 : 24 }, async () => {
        while (!bounded.aborted && next < targets.length && (!preferHint || !found.size)) await probe(targets[next++]!);
      }));
      if (!found.size) await waitUntil(nextRound, bounded);
    }
  }

  try {
    await Promise.all([watchSaved(), searchNetwork()]);
    return signal.aborted ? [] : [...found.values()];
  } finally { clearTimeout(deadline); clearTimeout(settle); stop.abort(); }
}

function validHello(hello: Hello): boolean {
  return hello?.protocol === 1 && uuid.test(hello.deviceId) && uuid.test(hello.sessionId)
    && typeof hello.salt === 'string' && /^[A-Za-z0-9+/]{22}==$/.test(hello.salt);
}

async function identify(input: string, signal: AbortSignal) {
  const address = normalizePhoneAddress(input);
  const hello: Hello = await request(address, '/v1/hello', signal);
  if (!validHello(hello) || hello.service !== 'gooz') throw new Error(t('transfer.incompatibleReceiver'));
  const name = typeof hello.deviceName === 'string' && hello.deviceName.trim()
    ? hello.deviceName.trim().slice(0, 80) : t('transfer.androidPhone');
  return { hello, phone: { address, deviceId: hello.deviceId, name } };
}

export function toBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  return btoa(chunks.join(''));
}
export function fromBase64(value: string): Uint8Array<ArrayBuffer> { return Uint8Array.from(atob(value), c => c.charCodeAt(0)); }
export async function derivePairingKey(code: string, salt: string): Promise<CryptoKey> {
  const digits = code.replace(/\s/g, '');
  if (!/^\d{8}$/.test(digits)) throw new Error(t('transfer.invalidCode'));
  const bytes = fromBase64(salt);
  if (bytes.length !== 16) throw new Error(t('transfer.invalidPair'));
  const material = await crypto.subtle.importKey('raw', encoder.encode(digits), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: bytes, iterations: 100_000, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function seal(key: CryptoKey, aad: string, plain: Uint8Array<ArrayBuffer>) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(aad) }, key, plain);
  return { iv: toBase64(iv), data: toBase64(new Uint8Array(encrypted)) };
}
export async function openEnvelope(key: CryptoKey, aad: string, envelope: { iv: string; data: string }): Promise<unknown> {
  try {
    const iv = fromBase64(envelope.iv);
    if (iv.length !== 12) throw new Error();
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(aad) }, key, fromBase64(envelope.data));
    return JSON.parse(decoder.decode(plain));
  } catch { throw new Error(t('transfer.verificationFailed')); }
}

function connectionError(signal: AbortSignal): Error {
  return new Error(t(signal.aborted ? 'transfer.waitCancelled' : 'transfer.unreachable'));
}

async function request(address: string, route: string, signal: AbortSignal, body?: unknown, clientId?: string): Promise<any> {
  let response: Response;
  try {
    response = await fetch(address + route, {
      method: body === undefined ? 'GET' : 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json', ...(clientId ? { 'X-Gooz-Client': clientId } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(route === '/v1/import' ? 60_000 : 10_000)]),
    });
  } catch {
    throw connectionError(signal);
  }
  if (response.status === 401 && clientId) {
    await response.body?.cancel();
    throw new PairingRequired();
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error(t('transfer.noResponse'));
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read().catch(() => { throw connectionError(signal); });
      if (done) break;
      size += value.length;
      if (size > 65536) { await reader.cancel(); throw new Error(t('transfer.invalidResponse')); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  let data: any;
  try { data = JSON.parse(decoder.decode(bytes)); } catch { throw new Error(t('transfer.noReceiver')); }
  if (!response.ok) throw new Error(typeof data.error === 'string' && data.error.length < 300 ? data.error : t('transfer.httpFailure', response.status));
  return data;
}

export class PhoneConnection {
  private constructor(readonly pair: PhonePair, private hello: Hello, private key: CryptoKey, private signal: AbortSignal) {}
  static async inspect(input: string, saved: PhonePair | null, signal: AbortSignal): Promise<Receiver> {
    const { hello, phone } = await identify(input, signal);
    if (saved?.deviceId !== phone.deviceId) return { ...phone, needsCode: true };
    // Older receivers check credentials on the import itself.
    if (hello.pairCheck === true) {
      const connection = await this.fromPair({ ...saved, address: phone.address }, hello, signal);
      const challenge = crypto.randomUUID();
      try {
        const reply = await connection.call('/v1/check', { challenge });
        if (reply?.challenge !== challenge) throw new Error(t('transfer.verificationFailed'));
      } catch (error) {
        if (error instanceof PairingRequired) return { ...phone, needsCode: true };
        throw error;
      }
    }
    return { ...phone, needsCode: false };
  }
  static async connect(input: string, saved: PhonePair | null, code: string, signal: AbortSignal, expectedId?: string): Promise<PhoneConnection> {
    const { phone: { address }, hello } = await identify(input, signal);
    if (expectedId && expectedId !== hello.deviceId) throw new PairingRequired();
    let pair: PhonePair;
    if (code.trim()) {
      const key = await derivePairingKey(code, hello.salt);
      const clientId = saved?.deviceId === hello.deviceId ? saved.clientId : crypto.randomUUID();
      const body = await seal(key, `${hello.sessionId}:/v1/pair`, encoder.encode(JSON.stringify({ clientId })));
      const envelope = await request(address, '/v1/pair', signal, body);
      const result = await openEnvelope(key, `${hello.sessionId}:/v1/pair:response`, envelope) as PhonePair;
      if (result.deviceId !== hello.deviceId || result.clientId !== clientId || typeof result.secret !== 'string' || fromBase64(result.secret).length !== 32) throw new Error(t('transfer.invalidPairResult'));
      pair = { address, deviceId: hello.deviceId, clientId, secret: result.secret };
    } else {
      if (!saved || saved.deviceId !== hello.deviceId) throw new PairingRequired();
      pair = { ...saved, address };
    }
    return this.fromPair(pair, hello, signal);
  }
  private static async fromPair(pair: PhonePair, hello: Hello, signal: AbortSignal) {
    const key = await crypto.subtle.importKey('raw', fromBase64(pair.secret), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    return new PhoneConnection(pair, hello, key, signal);
  }
  private async call(route: string, data: unknown): Promise<any> {
    const plain = encoder.encode(JSON.stringify(data));
    if (plain.length > MAX_BYTES) throw new Error(t('transfer.listTooLarge'));
    const envelope = await seal(this.key, `${this.hello.sessionId}:${route}`, plain);
    const result = await request(this.pair.address, route, this.signal, envelope, this.pair.clientId);
    return openEnvelope(this.key, `${this.hello.sessionId}:${route}:response`, result);
  }
  async send(store: AccountStore, transferId: string): Promise<TransferReceipt> {
    if (!store.accounts.length || store.accounts.length > 50_000) throw new Error(t('transfer.listCount'));
    return this.validateReceipt(await this.call('/v1/import', { ...accountPayload(store), transferId }), transferId);
  }
  async status(id: string): Promise<TransferReceipt> { return this.validateReceipt(await this.call('/v1/status', { transferId: id }), id); }
  private validateReceipt(receipt: TransferReceipt, id: string) {
    if (receipt.transferId !== id || !['pending', 'saved', 'cancelled'].includes(receipt.status)
      || ![receipt.added, receipt.updated, receipt.total].every(n => Number.isInteger(n) && n >= 0 && n <= 50_000)) throw new Error(t('transfer.invalidReceipt'));
    return receipt;
  }
}
