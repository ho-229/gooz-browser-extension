import type { ProfilePost } from './accounts';
export interface XPinIssue {
  code: 'metadata' | 'rate-limit' | 'denied' | 'unavailable' | 'response' | 'network' | 'timeout' | 'missing' | 'cooldown';
  status?: number;
  reader?: 'graphql';
  apiCode?: number;
}
export interface XApiUser { id: string; handle: string | null; name?: string; bio?: string; avatarUrl?: string; pinnedPosts?: ProfilePost[] }
export type XApiReply =
  | { kind: 'session'; ownerId: string }
  | { kind: 'page'; ownerId: string; users: XApiUser[]; nextCursor: string | null; waitUntil: number; pinIssue?: XPinIssue; pinRetryAt?: number }
  | { kind: 'rate-limit'; ownerId: string; waitUntil: number }
  | { kind: 'error'; code: 'source' | 'auth' | 'account-changed' | 'network' | 'response' | 'unavailable' };

/** Serialized into the X tab's isolated world. Never return or persist session credentials. */
export async function xApiPage(command: 'session' | 'page', expectedOwner = '', cursor = '-1', readPinned = true): Promise<XApiReply> {
  const error = (code: Extract<XApiReply, { kind: 'error' }>['code']): XApiReply => ({ kind: 'error', code });
  if (location.protocol !== 'https:' || location.port
    || !['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(location.hostname)) return error('source');
  const cookie = (name: string) => {
    const value = document.cookie.split(';').map(part => part.trim()).find(part => part.startsWith(`${name}=`));
    try { return value ? decodeURIComponent(value.slice(name.length + 1)) : ''; } catch { return ''; }
  };
  const owner = () => /^u=([1-9]\d{0,24})$/.exec(cookie('twid'))?.[1] ?? '';
  const ownerId = owner();
  const csrf = cookie('ct0');
  if (!ownerId || !csrf) return error('auth');
  if (command === 'session') return { kind: 'session', ownerId };
  if (command !== 'page' || !expectedOwner || ownerId !== expectedOwner) return error('account-changed');
  if (!/^(?:-1|[1-9]\d{0,99})$/.test(cursor)) return error('response');

  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 20_000);
  try {
    const url = new URL('/i/api/1.1/friends/list.json', location.origin);
    // Request a larger page; the returned users and cursor, not this count, determine progress.
    url.search = new URLSearchParams({ user_id: ownerId, count: '200', cursor, skip_status: 'true', include_user_entities: 'false' }).toString();
    // Public X web-client identifier, not a user's access token. Its compatibility may change.
    const webClient = 'AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';
    const response = await fetch(url.href, {
      method: 'GET', credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal: abort.signal,
      headers: { authorization: `Bearer ${webClient}`, 'x-csrf-token': csrf, 'x-twitter-auth-type': 'OAuth2Session', 'x-twitter-active-user': 'yes' },
    });
    if (owner() !== ownerId) return error('account-changed');
    const now = Date.now();
    const serverDate = Date.parse(response.headers.get('date') ?? '');
    const serverNow = Number.isFinite(serverDate) ? serverDate : now;
    const reset = Number(response.headers.get('x-rate-limit-reset')) * 1000;
    const retry = response.headers.get('retry-after');
    // Translate server timestamps to the local clock. Allow one second at the reset boundary.
    const resetAt = reset > 0 && reset >= serverNow ? now + reset - serverNow + 1000 : 0;
    const retryAt = retry ? (/^\d+$/.test(retry) ? now + Number(retry) * 1000 : now + Date.parse(retry) - serverNow) : 0;
    const future = [resetAt, retryAt].filter(value => Number.isFinite(value) && value >= now);
    const limitedUntil = () => future.length ? Math.max(now + 1000, ...future) : now + 15 * 60_000;
    if (response.status === 429) return { kind: 'rate-limit', ownerId, waitUntil: limitedUntil() };
    if ([401, 403].includes(response.status)) return error('auth');
    if (!response.ok) return error('unavailable');
    const data: unknown = await response.json();
    if (owner() !== ownerId) return error('account-changed');
    if (!data || typeof data !== 'object') return error('response');
    const body = data as Record<string, unknown>;
    if (Array.isArray(body.errors) && body.errors.length) {
      if (body.errors.some(item => item?.code === 88)) return { kind: 'rate-limit', ownerId, waitUntil: limitedUntil() };
      return error(body.errors.some(item => [32, 89, 135, 215, 326].includes(item?.code)) ? 'auth' : 'response');
    }
    if (!Array.isArray(body.users) || body.users.length > 1000) return error('response');
    const users: XApiUser[] = [];
    const pins = new Map<string, string[]>();
    for (const item of body.users) {
      if (!item || typeof item !== 'object') return error('response');
      const id = typeof item.id_str === 'string' ? item.id_str : Number.isSafeInteger(item.id) ? String(item.id) : '';
      if (!/^[1-9]\d{0,24}$/.test(id)) return error('response');
      const handle = typeof item.screen_name === 'string' && /^[a-zA-Z0-9_]{1,15}$/.test(item.screen_name) ? item.screen_name.toLowerCase() : null;
      const name = typeof item.name === 'string' ? item.name.trim().slice(0, 200) : '';
      const bio = typeof item.description === 'string' ? item.description.replace(/\r\n?/g, '\n').trim().slice(0, 5000) : undefined;
      let avatarUrl: string | undefined;
      try {
        const image = new URL(item.profile_image_url_https);
        if (image.protocol === 'https:' && image.hostname === 'pbs.twimg.com' && !image.port && !image.username && !image.password && !image.hash
          && image.pathname.startsWith('/profile_images/') && image.href.length <= 2048) avatarUrl = image.href;
      } catch { /* Older/deleted users may not have an image. */ }
      users.push({ id, handle, ...(name ? { name } : {}), ...(bio !== undefined ? { bio } : {}), ...(avatarUrl ? { avatarUrl } : {}) });
      if (Array.isArray(item.pinned_tweet_ids_str) && item.pinned_tweet_ids_str.length <= 5
        && item.pinned_tweet_ids_str.every((value: unknown) => typeof value === 'string' && /^[1-9]\d{0,24}$/.test(value))) {
        pins.set(id, item.pinned_tweet_ids_str);
        if (!item.pinned_tweet_ids_str.length) users[users.length - 1]!.pinnedPosts = [];
      }
    }
    const next = typeof body.next_cursor_str === 'string' ? body.next_cursor_str
      : Number.isSafeInteger(body.next_cursor) ? String(body.next_cursor) : '';
    // Missing or malformed cursors must never be mistaken for the last page.
    if (!/^\d{1,100}$/.test(next)) return error('response');
    const waitUntil = response.headers.get('x-rate-limit-remaining') === '0' ? limitedUntil() : 0;
    // Resolve only IDs explicitly marked as pinned. The newest post is not a pin.
    // Keep GraphQL GET URLs bounded: up to 50 unique IDs per request, no artist timelines.
    const ids = [...new Set([...pins.values()].flat())];
    const posts = new Map<string, ProfilePost>();
    clearTimeout(timeout); // A slow following response must not consume the pin lookup's time budget.
    let pinRetryAt: number | undefined;
    // An omitted pin field means unknown, not a failed post lookup. Warn only
    // when an explicitly returned pin ID could not be read.
    let pinIssue: XPinIssue | undefined;
    if (!readPinned && ids.length) pinIssue = { code: 'cooldown' };
    // X web client main.3c92591253dd3043a.js (2026-11-13), statuses.fetch.
    // Resolve the current query from the loaded public bundle; this snapshot is a fallback.
    let queryId = 'yW_CmYWEKwaOpAEHpNSReg';
    let features: Record<string, boolean> = {
      "creator_subscriptions_tweet_preview_api_enabled": true,
      "premium_content_api_read_enabled": false,
      "communities_web_enable_tweet_community_results_fetch": true,
      "c9s_tweet_anatomy_moderator_badge_enabled": true,
      "responsive_web_grok_analyze_button_fetch_trends_enabled": false,
      "responsive_web_grok_analyze_post_followups_enabled": true,
      "rweb_cashtags_composer_attachment_enabled": true,
      "responsive_web_jetfuel_frame": true,
      "rweb_sports_post_context_enabled": true,
      "x_elections_post_context_enabled": true,
      "responsive_web_grok_share_attachment_enabled": true,
      "responsive_web_grok_annotations_enabled": true,
      "articles_preview_enabled": true,
      "responsive_web_edit_tweet_api_enabled": true,
      "rweb_conversational_replies_downvote_enabled": false,
      "graphql_is_translatable_rweb_tweet_is_translatable_enabled": true,
      "view_counts_everywhere_api_enabled": true,
      "longform_notetweets_consumption_enabled": true,
      "responsive_web_twitter_article_tweet_consumption_enabled": true,
      "content_disclosure_indicator_enabled": true,
      "content_disclosure_ai_generated_indicator_enabled": true,
      "responsive_web_grok_show_grok_translated_post": true,
      "responsive_web_grok_analysis_button_from_backend": true,
      "post_ctas_fetch_enabled": true,
      "freedom_of_speech_not_reach_fetch_enabled": true,
      "standardized_nudges_misinfo": true,
      "tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled": true,
      "rweb_cashtags_enabled": true,
      "longform_notetweets_rich_text_read_enabled": true,
      "longform_notetweets_inline_media_enabled": false,
      "profile_label_improvements_pcf_label_in_post_enabled": true,
      "responsive_web_profile_redirect_enabled": true,
      "rweb_tipjar_consumption_enabled": false,
      "verified_phone_label_enabled": false,
      "responsive_web_nested_quote_preview_enabled": true,
      "responsive_web_grok_image_annotation_enabled": true,
      "responsive_web_grok_imagine_annotation_enabled": true,
      "responsive_web_made_on_x_label_enabled": false,
      "responsive_web_grok_community_note_auto_translation_is_enabled": true,
      "responsive_web_graphql_timeline_navigation_enabled": true
    };
    const fieldToggles = { withArticleRichContentState: true, withArticlePlainText: false,
      withArticleSummaryText: true, withArticleVoiceOver: true, withGrokAnalyze: false,
      withDisallowedReplyControls: false, withPayments: false, withDmBlocks: false, withAuxiliaryUserLabels: false };
    if (readPinned && ids.length) {
      const bundle = Array.from(document.scripts ?? []).map(script => script.src).find(src =>
        /^https:\/\/abs\.twimg\.com\/responsive-web\/client-web\/main\.[a-zA-Z0-9]+\.js$/.test(src));
      const isolated = globalThis as typeof globalThis & { __goozPinQuery?: { bundle: string; queryId: string; features: Record<string, boolean> } };
      if (bundle && isolated.__goozPinQuery?.bundle !== bundle) {
        const discoveryAbort = new AbortController();
        const discoveryTimer = setTimeout(() => discoveryAbort.abort(), 8000);
        try {
          // Public code only: never send X credentials to the asset host or evaluate fetched code.
          const source = await fetch(bundle, { credentials: 'omit', redirect: 'error', signal: discoveryAbort.signal });
          if (source.ok) {
            const code = await source.text();
            const match = code.length <= 3_000_000 && /queryId:"([A-Za-z0-9_-]{1,100})",operationName:"TweetResultsByRestIds",operationType:"query",metadata:\{featureSwitches:(\[[^\]]{0,12000}\])/.exec(code);
            if (match) {
              const switches: unknown = JSON.parse(match[2]!);
              if (Array.isArray(switches) && switches.length <= 150 && switches.every(key => typeof key === 'string' && /^[a-z0-9_]{1,150}$/.test(key))) {
                queryId = match[1]!;
                features = Object.fromEntries(switches.map(key => [key, features[key] ?? false]));
              }
            }
          }
        } catch { /* The bundled snapshot is still usable if public asset loading is unavailable. */ }
        finally { clearTimeout(discoveryTimer); }
        isolated.__goozPinQuery = { bundle, queryId, features };
      }
      if (bundle && isolated.__goozPinQuery?.bundle === bundle) ({ queryId, features } = isolated.__goozPinQuery);
    }
    for (let offset = 0; readPinned && offset < ids.length; offset += 50) {
      const lookupAbort = new AbortController();
      const lookupTimeout = setTimeout(() => lookupAbort.abort(), 20_000);
      try {
        const lookup = new URL(`/i/api/graphql/${queryId}/TweetResultsByRestIds`, location.origin);
        const batch = ids.slice(offset, offset + 50);
        lookup.search = new URLSearchParams({
          variables: JSON.stringify({ tweetIds: batch, includePromotedContent: true, withBirdwatchNotes: true, withVoice: true, withCommunity: true }),
          features: JSON.stringify(features), fieldToggles: JSON.stringify(fieldToggles),
        }).toString();
        const result = await fetch(lookup.href, { method: 'GET', credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal: lookupAbort.signal,
          headers: { authorization: `Bearer ${webClient}`, 'x-csrf-token': csrf, 'x-twitter-auth-type': 'OAuth2Session', 'x-twitter-active-user': 'yes' } });
        if (owner() !== ownerId) return error('account-changed');
        const payload: unknown = await result.json().catch(error => { if (lookupAbort.signal.aborted) throw error; return null; });
        const body = payload && typeof payload === 'object' ? payload as { data?: { tweetResult?: unknown }; errors?: { code?: number }[] } : undefined;
        const found = body?.data?.tweetResult;
        const errors = body?.errors;
        const apiCode = Array.isArray(errors) ? errors.find(item => Number.isSafeInteger(item?.code))?.code : undefined;
        if (!result.ok || !Array.isArray(found) || [88, 32, 89, 135, 215, 326].includes(apiCode ?? 0)) {
          const server = Date.parse(result.headers.get('date') ?? '') || Date.now();
          const reset = Number(result.headers.get('x-rate-limit-reset')) * 1000;
          const retryHeader = result.headers.get('retry-after') ?? '';
          const retry = /^\d+$/.test(retryHeader) ? Number(retryHeader) * 1000 : Date.parse(retryHeader) - server;
          pinRetryAt = Date.now() + Math.max(15 * 60_000, Number.isFinite(reset) ? reset - server + 1000 : 0, Number.isFinite(retry) ? retry : 0);
          pinIssue = { code: result.status === 429 || apiCode === 88 ? 'rate-limit'
            : [401, 403].includes(result.status) || [32, 89, 135, 215, 326].includes(apiCode ?? 0) ? 'denied'
            : !result.ok ? 'unavailable' : 'response', status: result.status,
            ...(apiCode !== undefined ? { apiCode } : {}), reader: 'graphql' };
          break;
        }
        for (const item of found) {
          const raw = item?.result;
          const post = raw?.__typename === 'TweetWithVisibilityResults' ? raw.tweet : raw;
          if (!post || post.__typename !== 'Tweet' || typeof post.rest_id !== 'string' || !batch.includes(post.rest_id)) continue;
          // Only this pinned tweet's own body. Quoted/retweeted authors are not booth evidence.
          const legacy = post.legacy;
          if (!legacy || legacy.retweeted_status_result || legacy.retweeted_status) continue;
          const note = post.note_tweet?.note_tweet_results?.result?.text;
          const text = typeof note === 'string' ? note : legacy.truncated !== true ? legacy.full_text : undefined;
          if (typeof text !== 'string') continue;
          const created = Date.parse(legacy.created_at);
          posts.set(post.rest_id, { id: post.rest_id, text: text.slice(0, 25000),
            ...(Number.isFinite(created) ? { createdAt: new Date(created).toISOString() } : {}) });
        }
        if (result.headers.get('x-rate-limit-remaining') === '0') {
          const server = Date.parse(result.headers.get('date') ?? '') || Date.now();
          const reset = Number(result.headers.get('x-rate-limit-reset')) * 1000;
          const retryHeader = result.headers.get('retry-after') ?? '';
          const retry = /^\d+$/.test(retryHeader) ? Number(retryHeader) * 1000 : Date.parse(retryHeader) - server;
          const delay = Math.max(Number.isFinite(reset) ? reset - server + 1000 : 0, Number.isFinite(retry) ? retry : 0);
          pinRetryAt = Date.now() + (delay > 0 ? delay : 15 * 60_000);
          if (offset + batch.length < ids.length) { pinIssue = { code: 'rate-limit', status: result.status, reader: 'graphql' }; break; }
        }
      } catch {
        pinRetryAt = Date.now() + 15 * 60_000;
        pinIssue = { code: lookupAbort.signal.aborted ? 'timeout' : 'network' };
        break;
      } finally { clearTimeout(lookupTimeout); }
    }
    for (const user of users) {
      const wanted = pins.get(user.id);
      if (wanted?.length && wanted.every(id => posts.has(id))) user.pinnedPosts = wanted.map(id => posts.get(id)!);
      else if (wanted?.length && readPinned) pinIssue ??= { code: 'missing' };
    }
    if (owner() !== ownerId) return error('account-changed');
    return { kind: 'page', ownerId, users, nextCursor: next === '0' ? null : next, waitUntil,
      ...(pinIssue ? { pinIssue } : {}), ...(pinRetryAt ? { pinRetryAt } : {}) };
  } catch {
    return error('network');
  } finally { clearTimeout(timeout); }
}
