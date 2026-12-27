export type PixivScope = 'show' | 'hide';
export interface PixivApiUser { id: string; name: string | null; bio?: string; avatarUrl?: string }
export type PixivApiReply =
  | { kind: 'session'; ownerId: string }
  | { kind: 'profile'; user: PixivApiUser }
  | { kind: 'page'; ownerId: string; users: PixivApiUser[]; total: number; scope: PixivScope; offset: number }
  | { kind: 'rate-limit'; ownerId: string; waitUntil: number }
  | { kind: 'error'; code: 'source' | 'auth' | 'account-changed' | 'network' | 'response' | 'unavailable' };

/** Runs in the authorized Pixiv tab. Only profile fields leave this function. */
export async function pixivApiPage(command: 'session' | 'page' | { profileId: string }, expectedOwner = '', scope: PixivScope = 'show', offset = 0): Promise<PixivApiReply> {
  const error = (code: Extract<PixivApiReply, { kind: 'error' }>['code']): PixivApiReply => ({ kind: 'error', code });
  if (location.protocol !== 'https:' || location.port || !['www.pixiv.net', 'pixiv.net'].includes(location.hostname)) return error('source');
  if (command !== 'page' && command !== 'session'
    && (typeof command?.profileId !== 'string' || !/^[1-9]\d{0,24}$/.test(command.profileId))) return error('response');
  if (!['show', 'hide'].includes(scope)
    || !Number.isSafeInteger(offset) || offset < 0 || offset > Number.MAX_SAFE_INTEGER - 100) return error('response');
  if (command === 'page' && !/^[1-9]\d{0,24}$/.test(expectedOwner)) return error('response');
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 20_000);
  const get = (url: URL) => fetch(url.href, { method: 'GET', credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal: abort.signal });
  const limited = (response: Response, ownerId: string): PixivApiReply => {
    const now = Date.now();
    const retry = response.headers.get('retry-after') ?? '';
    const serverDate = Date.parse(response.headers.get('date') ?? '');
    const delay = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - (Number.isFinite(serverDate) ? serverDate : now);
    return { kind: 'rate-limit', ownerId, waitUntil: now + (Number.isFinite(delay) && delay >= 0 ? Math.max(1000, delay) : 15 * 60_000) };
  };
  function readUser(id: string, rawName: unknown, comment: unknown, avatar: unknown): PixivApiUser {
    const name = typeof rawName === 'string' ? rawName.trim().slice(0, 200) || null : null;
    const bio = typeof comment === 'string' ? comment.replace(/\r\n?/g, '\n').trim().slice(0, 5000) : undefined;
    let avatarUrl: string | undefined;
    try {
      const image = new URL(String(avatar));
      if (image.protocol === 'https:' && image.hostname === 'i.pximg.net' && !image.port && !image.username && !image.password && !image.hash
        && image.href.length <= 2048) avatarUrl = image.href;
    } catch { /* Missing avatars do not invalidate the account. */ }
    return { id, name, ...(bio !== undefined ? { bio } : {}), ...(avatarUrl ? { avatarUrl } : {}) };
  }
  try {
    if (typeof command === 'object') {
      const response = await get(new URL(`/ajax/user/${command.profileId}?full=1`, location.origin));
      if (response.status === 429) return limited(response, '');
      if ([401, 403].includes(response.status)) return error('auth');
      if (response.status === 404) return error('unavailable');
      if (!response.ok) return error('network');
      const data = await response.json();
      const profile = data?.body;
      if (data?.error === true || String(profile?.userId) !== command.profileId) return error('unavailable');
      if (data?.error !== false || typeof profile.name !== 'string' || !profile.name.trim()) return error('response');
      return { kind: 'profile', user: readUser(command.profileId, profile.name, profile.comment, profile.imageBig || profile.image) };
    }
    // Read a fresh server-rendered page: an already-open tab may retain another login's metadata.
    const sessionResponse = await get(new URL('/', location.origin));
    if (sessionResponse.status === 429) return limited(sessionResponse, expectedOwner);
    if ([401, 403].includes(sessionResponse.status)) return error('auth');
    if (!sessionResponse.ok) return error('unavailable');
    const html = await sessionResponse.text();
    const head = /<head\b[^>]*>([\s\S]*?)<\/head\s*>/i.exec(html)?.[1] ?? '';
    const ids = new Set<string>();
    for (const script of head.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
      const patterns = [/\buser_id\s*:\s*["']([1-9]\d{0,24})["']/g, /["']user_id["']\s*,\s*(?:["']([1-9]\d{0,24})["']|([1-9]\d{0,24})\b)/g];
      for (const pattern of patterns) for (const match of script[1]!.matchAll(pattern)) ids.add(match[1] ?? match[2]!);
    }
    // Never substitute the viewed artist's ID or guess when login markers disagree.
    if (ids.size !== 1) return error('auth');
    const ownerId = [...ids][0]!;
    if (command === 'session') return { kind: 'session', ownerId };
    if (ownerId !== expectedOwner) return error('account-changed');

    const url = new URL(`/ajax/user/${ownerId}/following`, location.origin);
    url.search = new URLSearchParams({ offset: String(offset), limit: '100', rest: scope, tag: '', lang: 'zh' }).toString();
    const response = await get(url);
    if (response.status === 429) return limited(response, ownerId);
    if ([401, 403].includes(response.status)) return error('auth');
    if (!response.ok) return error('unavailable');
    const data: unknown = await response.json();
    if (!data || typeof data !== 'object') return error('response');
    const envelope = data as { error?: unknown; body?: { users?: unknown; total?: unknown } };
    if (envelope.error === true) return error('unavailable');
    const body = envelope.body;
    if (envelope.error !== false || !body || !Array.isArray(body.users) || body.users.length > 100
      || !Number.isSafeInteger(body.total) || (body.total as number) < 0) return error('response');
    const users: PixivApiUser[] = [];
    for (const item of body.users) {
      if (!item || typeof item !== 'object') return error('response');
      const id = typeof item.userId === 'string' ? item.userId : Number.isSafeInteger(item.userId) ? String(item.userId) : '';
      if (!/^[1-9]\d{0,24}$/.test(id)) return error('response');
      users.push(readUser(id, item.userName, item.userComment, item.profileImageUrl));
    }
    if ((body.total as number) === 0 && users.length) return error('response');
    return { kind: 'page', ownerId, users, total: body.total as number, scope, offset };
  } catch { return error('network'); }
  finally { clearTimeout(timeout); }
}
