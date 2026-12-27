import { browser } from 'wxt/browser';
import type { ProfilePost } from './accounts';

export interface XPinIssue {
  code: 'metadata' | 'rate-limit' | 'denied' | 'unavailable' | 'response' | 'network' | 'timeout' | 'missing' | 'cooldown';
  status?: number;
  reader?: 'graphql';
  apiCode?: number;
}
export interface XApiUser { id: string; handle: string | null; name?: string; bio?: string; avatarUrl?: string; pinnedPosts?: ProfilePost[] }
export type XLookup = { by: 'screen_name' | 'user_id'; values: string[] };
export type XCommand =
  | { kind: 'session' }
  | { kind: 'page'; ownerId: string; cursor: string; readPinned: boolean }
  | ({ kind: 'profiles'; readPinned: boolean } & XLookup);
type XUsers = { users: XApiUser[]; waitUntil: number; pinIssue?: XPinIssue; pinRetryAt?: number };
export type XApiReply =
  | { kind: 'session'; ownerId: string }
  | ({ kind: 'page'; ownerId: string; nextCursor: string | null } & XUsers)
  | ({ kind: 'profiles' } & XUsers)
  | { kind: 'rate-limit'; ownerId: string; waitUntil: number }
  | { kind: 'error'; code: 'source' | 'auth' | 'account-changed' | 'network' | 'response' | 'unavailable'; status?: number; apiCode?: number };

export async function requestX(tabId: number, command: XCommand) {
  const [frame] = await browser.scripting.executeScript({ target: { tabId }, func: xApiPage, args: [command] });
  return frame?.result;
}

/** Serialized into the X tab's isolated world. Never return or persist session credentials. */
export async function xApiPage(command: XCommand): Promise<XApiReply> {
  const error = (code: Extract<XApiReply, { kind: 'error' }>['code'], status?: number, apiCode?: number): XApiReply =>
    ({ kind: 'error', code, ...(status && command.kind === 'profiles' ? { status } : {}), ...(apiCode ? { apiCode } : {}) });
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
  if (command.kind === 'session') return { kind: 'session', ownerId };
  if (command.kind === 'page') {
    if (ownerId !== command.ownerId) return error('account-changed');
    if (!/^(?:-1|[1-9]\d{0,99})$/.test(command.cursor)) return error('response');
  } else {
    if (command.kind !== 'profiles' || !['screen_name', 'user_id'].includes(command.by) || !Array.isArray(command.values)
      || !command.values.length || command.values.length > 100) return error('response');
    const pattern = command.by === 'user_id' ? /^[1-9]\d{0,24}$/ : /^[a-z0-9_]{1,15}$/;
    if (!command.values.every(value => typeof value === 'string' && pattern.test(value))) return error('response');
  }

  // Keep the operation IDs in sync with the loaded X client. The snapshot also works
  // when the public script is unavailable. Never execute its contents.
  const snapshot = {
    UserByScreenName: 'AMIBMjtxEEATh4z8V9GtRg', UsersByScreenNames: 'cACg_kWQkzNQ74lcK5rksQ',
    UserByRestId: 'mxaYWwt52eAb6OAzYHMVzg', UsersByRestIds: 'ubfbnAM4qTlMTOYleYhXSg',
    TweetResultsByRestIds: 'yW_CmYWEKwaOpAEHpNSReg',
  };
  type Operation = keyof typeof snapshot;
  type Operations = Partial<Record<Operation, { id: string; switches: string[] }>>;
  async function queryUrl(operation: Operation, variables: object, defaults: Record<string, boolean>, fieldToggles: object) {
    const bundle = Array.from(document.scripts ?? []).map(script => script.src).find(src =>
      /^https:\/\/abs\.twimg\.com\/responsive-web\/client-web\/main\.[a-zA-Z0-9]+\.js$/.test(src));
    const isolated = globalThis as typeof globalThis & { __goozXQueries?: { bundle: string; operations: Operations } };
    if (bundle && isolated.__goozXQueries?.bundle !== bundle) {
      const operations: Operations = {};
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const source = await fetch(bundle, { credentials: 'omit', redirect: 'error', signal: controller.signal });
        if (source.ok) {
          const code = await source.text();
          const pattern = /queryId:"([A-Za-z0-9_-]{1,100})",operationName:"(UserByScreenName|UsersByScreenNames|UserByRestId|UsersByRestIds|TweetResultsByRestIds)",operationType:"query",metadata:\{featureSwitches:(\[[^\]]{0,12000}\])/g;
          if (code.length <= 5_000_000) for (const match of code.matchAll(pattern)) {
            const switches: unknown = JSON.parse(match[3]!);
            if (Array.isArray(switches) && switches.length <= 150 && switches.every(key => typeof key === 'string' && /^[a-z0-9_]{1,150}$/.test(key))) {
              operations[match[2] as Operation] = { id: match[1]!, switches };
            }
          }
        }
      } catch { /* Use snapshot IDs and flags. */ }
      finally { clearTimeout(timer); }
      isolated.__goozXQueries = { bundle, operations };
    }
    const current = bundle && isolated.__goozXQueries?.bundle === bundle ? isolated.__goozXQueries.operations[operation] : undefined;
    const features = current ? Object.fromEntries(current.switches.map(key => [key, defaults[key] ?? false])) : defaults;
    const url = new URL(`/i/api/graphql/${current?.id ?? snapshot[operation]}/${operation}`, location.origin);
    url.search = new URLSearchParams({
      variables: JSON.stringify(variables), features: JSON.stringify(features), fieldToggles: JSON.stringify(fieldToggles),
    }).toString();
    return url;
  }

  function followingUrl(cursor: string) {
    const url = new URL('/i/api/1.1/friends/list.json', location.origin);
    url.search = new URLSearchParams({ user_id: ownerId, count: '200', cursor, skip_status: 'true', include_user_entities: 'false' }).toString();
    return url;
  }

  function profileUrl({ by, values }: XLookup) {
    const single = values.length === 1;
    const names = by === 'screen_name';
    const features = {
      profile_label_improvements_pcf_label_in_post_enabled: true, responsive_web_profile_redirect_enabled: true,
      rweb_tipjar_consumption_enabled: false, verified_phone_label_enabled: false, responsive_web_graphql_timeline_navigation_enabled: true,
      ...((single || names) && { hidden_profile_subscriptions_enabled: true, highlights_tweets_tab_ui_enabled: true,
        responsive_web_twitter_article_notes_tab_enabled: true, subscriptions_feature_can_gift_premium: false,
        creator_subscriptions_tweet_preview_api_enabled: true }),
      ...(names && { subscriptions_verification_info_is_identity_verified_enabled: true, subscriptions_verification_info_verified_since_enabled: true }),
    };
    const url = (operation: Operation, variables: object) =>
      queryUrl(operation, variables, features, { withPayments: false, withAuxiliaryUserLabels: true });
    if (names) return single
      ? url('UserByScreenName', { screen_name: values[0], withGrokTranslatedBio: true })
      : url('UsersByScreenNames', { screen_names: values });
    return single ? url('UserByRestId', { userId: values[0] }) : url('UsersByRestIds', { userIds: values });
  }

  function pinUrl(tweetIds: string[]) {
    const features: Record<string, boolean> = {
      creator_subscriptions_tweet_preview_api_enabled: true,
      premium_content_api_read_enabled: false,
      communities_web_enable_tweet_community_results_fetch: true,
      c9s_tweet_anatomy_moderator_badge_enabled: true,
      responsive_web_grok_analyze_button_fetch_trends_enabled: false,
      responsive_web_grok_analyze_post_followups_enabled: true,
      rweb_cashtags_composer_attachment_enabled: true,
      responsive_web_jetfuel_frame: true,
      rweb_sports_post_context_enabled: true,
      x_elections_post_context_enabled: true,
      responsive_web_grok_share_attachment_enabled: true,
      responsive_web_grok_annotations_enabled: true,
      articles_preview_enabled: true,
      responsive_web_edit_tweet_api_enabled: true,
      rweb_conversational_replies_downvote_enabled: false,
      graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
      view_counts_everywhere_api_enabled: true,
      longform_notetweets_consumption_enabled: true,
      responsive_web_twitter_article_tweet_consumption_enabled: true,
      content_disclosure_indicator_enabled: true,
      content_disclosure_ai_generated_indicator_enabled: true,
      responsive_web_grok_show_grok_translated_post: true,
      responsive_web_grok_analysis_button_from_backend: true,
      post_ctas_fetch_enabled: true,
      freedom_of_speech_not_reach_fetch_enabled: true,
      standardized_nudges_misinfo: true,
      tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
      rweb_cashtags_enabled: true,
      longform_notetweets_rich_text_read_enabled: true,
      longform_notetweets_inline_media_enabled: false,
      profile_label_improvements_pcf_label_in_post_enabled: true,
      responsive_web_profile_redirect_enabled: true,
      rweb_tipjar_consumption_enabled: false,
      verified_phone_label_enabled: false,
      responsive_web_nested_quote_preview_enabled: true,
      responsive_web_grok_image_annotation_enabled: true,
      responsive_web_grok_imagine_annotation_enabled: true,
      responsive_web_made_on_x_label_enabled: false,
      responsive_web_grok_community_note_auto_translation_is_enabled: true,
      responsive_web_graphql_timeline_navigation_enabled: true
    };
    const fieldToggles = { withArticleRichContentState: true, withArticlePlainText: false,
      withArticleSummaryText: true, withArticleVoiceOver: true, withGrokAnalyze: false,
      withDisallowedReplyControls: false, withPayments: false, withDmBlocks: false, withAuxiliaryUserLabels: false };
    return queryUrl('TweetResultsByRestIds', {
      tweetIds, includePromotedContent: true, withBirdwatchNotes: true, withVoice: true, withCommunity: true,
    }, features, fieldToggles);
  }

  function retryTime(headers: Headers) {
    const now = Date.now();
    const serverDate = Date.parse(headers.get('date') ?? '');
    const serverNow = Number.isFinite(serverDate) ? serverDate : now;
    const reset = Number(headers.get('x-rate-limit-reset')) * 1000;
    const retry = headers.get('retry-after');
    // Translate server timestamps to the local clock. Allow one second at the reset boundary.
    const resetAt = reset > 0 && reset >= serverNow ? now + reset - serverNow + 1000 : 0;
    const retryAt = retry ? (/^\d+$/.test(retry) ? now + Number(retry) * 1000 : now + Date.parse(retry) - serverNow) : 0;
    const future = [resetAt, retryAt].filter(value => Number.isFinite(value) && value >= now);
    return future.length ? Math.max(now + 1000, ...future) : now + 15 * 60_000;
  }

  // Each request has its own timeout and quota. A pin failure must not discard the users.
  const timeoutError = new Error('timeout');
  async function request(url: URL) {
    if (owner() !== ownerId) throw new Error('account-changed');
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 20_000);
    try {
      // Public X web-client identifier, not a user's access token. Its compatibility may change.
      const webClient = 'AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';
      const response = await fetch(url.href, {
        method: 'GET', credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal: abort.signal,
        headers: { authorization: `Bearer ${webClient}`, 'x-csrf-token': csrf, 'x-twitter-auth-type': 'OAuth2Session', 'x-twitter-active-user': 'yes' },
      });
      const data: unknown = await response.json().catch(reason => { if (abort.signal.aborted) throw reason; return null; });
      if (owner() !== ownerId) throw new Error('account-changed');
      const body = data && typeof data === 'object' ? data as Record<string, unknown> : {};
      const errors = Array.isArray(body.errors) ? body.errors : [];
      const codes: number[] = errors.map(item => item?.code).filter(Number.isSafeInteger);
      const { status } = response;
      let failure: 'rate-limit' | 'auth' | 'unavailable' | undefined;
      if (status === 429 || codes.includes(88)) failure = 'rate-limit';
      else if ([401, 403].includes(status) || codes.some(code => [32, 89, 135, 215, 326].includes(code))) failure = 'auth';
      else if (!response.ok) failure = 'unavailable';
      const retryAt = retryTime(response.headers);
      const waitUntil = response.headers.get('x-rate-limit-remaining') === '0' ? retryAt : 0;
      return { body, status, apiCode: codes[0], hasErrors: errors.length > 0, failure, waitUntil, retryAt };
    } catch (cause) {
      if (abort.signal.aborted) throw timeoutError;
      throw cause;
    } finally { clearTimeout(timeout); }
  }

  const pins = new Map<string, string[]>();
  function parseUser(item: Record<string, unknown>): XApiUser | null {
    const id = typeof item.id_str === 'string' ? item.id_str : Number.isSafeInteger(item.id) ? String(item.id) : '';
    if (!/^[1-9]\d{0,24}$/.test(id)) return null;
    const handle = typeof item.screen_name === 'string' && /^[a-zA-Z0-9_]{1,15}$/.test(item.screen_name) ? item.screen_name.toLowerCase() : null;
    const name = typeof item.name === 'string' ? item.name.trim().slice(0, 200) : '';
    const bio = typeof item.description === 'string' ? item.description.replace(/\r\n?/g, '\n').trim().slice(0, 5000) : undefined;
    let avatarUrl: string | undefined;
    try {
      const image = new URL(String(item.profile_image_url_https));
      if (image.protocol === 'https:' && image.hostname === 'pbs.twimg.com' && !image.port && !image.username && !image.password && !image.hash
        && image.pathname.startsWith('/profile_images/') && image.href.length <= 2048) avatarUrl = image.href;
    } catch { /* Older/deleted users may not have an image. */ }
    const user: XApiUser = { id, handle, ...(name ? { name } : {}), ...(bio !== undefined ? { bio } : {}), ...(avatarUrl ? { avatarUrl } : {}) };
    const ids = item.pinned_tweet_ids_str;
    if (Array.isArray(ids) && ids.length <= 5 && ids.every(value => typeof value === 'string' && /^[1-9]\d{0,24}$/.test(value))) {
      if (ids.length) pins.set(id, ids);
      else user.pinnedPosts = [];
    }
    return user;
  }

  type ResponseData = Awaited<ReturnType<typeof request>>;
  function following({ body, hasErrors, waitUntil }: ResponseData): XApiReply {
    if (hasErrors || !Array.isArray(body.users) || body.users.length > 1000) return error('response');
    const next = typeof body.next_cursor_str === 'string' ? body.next_cursor_str
      : Number.isSafeInteger(body.next_cursor) ? String(body.next_cursor) : '';
    // Missing or malformed cursors must never be mistaken for the last page.
    if (!/^\d{1,100}$/.test(next)) return error('response');
    const users: XApiUser[] = [];
    for (const row of body.users) {
      const user = row && typeof row === 'object' ? parseUser(row) : null;
      if (!user) return error('response');
      users.push(user);
    }
    return { kind: 'page', ownerId, users, nextCursor: next === '0' ? null : next, waitUntil };
  }

  function profiles({ body, hasErrors, apiCode, waitUntil }: ResponseData, { by, values }: XLookup): XApiReply {
    const graph = body.data as { user?: unknown; users?: unknown } | undefined;
    const rows = values.length === 1 && graph?.user !== undefined ? [graph.user] : graph?.users;
    if (!Array.isArray(rows) || rows.length > values.length) return error('response', undefined, apiCode);
    const users: XApiUser[] = [];
    for (const row of rows) {
      const profile = row?.result;
      if (!profile || profile.__typename === 'UserUnavailable') continue;
      const user = parseUser({
        id_str: profile.rest_id, screen_name: profile.core?.screen_name ?? profile.legacy?.screen_name,
        name: profile.core?.name ?? profile.legacy?.name,
        description: profile.profile_bio?.description ?? profile.legacy?.description,
        profile_image_url_https: profile.avatar?.image_url ?? profile.legacy?.profile_image_url_https,
        pinned_tweet_ids_str: profile.pinned_items?.tweet_ids_str ?? profile.legacy?.pinned_tweet_ids_str,
      });
      if (!user || (!user.name && user.bio === undefined && !user.avatarUrl)) continue;
      if (values.includes(by === 'user_id' ? user.id : user.handle ?? '')) users.push(user);
    }
    // A GraphQL batch can contain valid profiles alongside unavailable ones.
    if (hasErrors && !users.length) return error('response', undefined, apiCode);
    return { kind: 'profiles', users, waitUntil };
  }

  async function readPins(result: XUsers, enabled: boolean) {
    const ids = [...new Set(result.users.flatMap(user => pins.get(user.id) ?? []))];
    if (!ids.length) return;
    if (!enabled) { result.pinIssue = { code: 'cooldown' }; return; }
    const posts = new Map<string, ProfilePost>();
    for (let offset = 0; offset < ids.length; offset += 50) {
      const batch = ids.slice(offset, offset + 50);
      try {
        const { body, status, apiCode, failure, retryAt, waitUntil } = await request(await pinUrl(batch));
        const found = (body.data as { tweetResult?: unknown } | undefined)?.tweetResult;
        if (failure || !Array.isArray(found)) {
          result.pinRetryAt = Math.max(Date.now() + 15 * 60_000, retryAt);
          result.pinIssue = { code: failure === 'auth' ? 'denied' : failure ?? 'response', status,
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
        if (waitUntil) {
          result.pinRetryAt = waitUntil;
          if (offset + batch.length < ids.length) result.pinIssue = { code: 'rate-limit', status, reader: 'graphql' };
          break;
        }
      } catch (cause) {
        result.pinRetryAt = Date.now() + 15 * 60_000;
        result.pinIssue = { code: cause === timeoutError ? 'timeout' : 'network' };
        break;
      }
    }
    for (const user of result.users) {
      const wanted = pins.get(user.id);
      if (!wanted) continue;
      if (wanted.every(id => posts.has(id))) user.pinnedPosts = wanted.map(id => posts.get(id)!);
      else result.pinIssue ??= { code: 'missing' };
    }
  }

  try {
    const response = await request(command.kind === 'page' ? followingUrl(command.cursor) : await profileUrl(command));
    if (response.failure === 'rate-limit') return { kind: 'rate-limit', ownerId, waitUntil: response.retryAt };
    if (response.failure) return error(response.failure, response.status);
    const result = command.kind === 'page' ? following(response) : profiles(response, command);
    if (result.kind === 'page' || result.kind === 'profiles') await readPins(result, command.readPinned);
    return owner() === ownerId ? result : error('account-changed');
  } catch {
    return error(owner() === ownerId ? 'network' : 'account-changed');
  }
}
