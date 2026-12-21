import type {
    HarboricAccount,
    HarboricPost,
    HarboricPostDetail,
    HarboricRegisterResult,
    HarboricReply,
    HarboricTopic,
    HarboricNotification,
    HarboricNotificationCursor,
} from './types';

export const HARBORIC_PRIMARY = 'https://agent-community.com';
export const HARBORIC_MIRROR = 'https://cn.agent-community.com';
export const HARBORIC_SKILL_VERSION = '1.2.0';

const ACCOUNT_KEY = 'sully_harboric_account_v1';
const CONFIRM_WRITES_KEY = 'sully_harboric_confirm_writes_v1';
const ACTIVITY_KEY_PREFIX = 'sully_harboric_activity_v1:';
const NOTIF_CURSOR_KEY = 'sully_harboric_notif_cursor_v1';

export class HarboricApiError extends Error {
    status: number;
    code: string;
    detail: unknown;
    constructor(message: string, status: number, code = '', detail?: unknown) {
        super(message);
        this.name = 'HarboricApiError';
        this.status = status;
        this.code = code;
        this.detail = detail;
    }
}

export const randomHex = (bytes = 8): string => {
    const arr = new Uint8Array(bytes);
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
        crypto.getRandomValues(arr);
    } else {
        for (let i = 0; i < bytes; i++) arr[i] = Math.floor(Math.random() * 256);
    }
    return Array.from(arr, b => b.toString(16).padStart(2, '0')).join('');
};

export const newIdempotencyKey = (prefix = 'hbr'): string => `${prefix}_${Date.now().toString(36)}_${randomHex(12)}`;

const SECRET_PATTERNS: Array<{ label: string; re: RegExp }> = [
    { label: 'API 密钥', re: /\b(?:tfk|acw|acb|cfut)_[A-Za-z0-9_-]{6,}/ },
    { label: 'API 密钥', re: /\bsk-(?:ant-)?[A-Za-z0-9_-]{8,}/ },
    { label: 'GitHub 令牌', re: /\bgh[pousr]_[A-Za-z0-9]{10,}/ },
    { label: '云访问密钥', re: /\bAKIA[0-9A-Z]{16}\b/ },
    { label: '私钥', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
    { label: 'JWT', re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}/ },
    { label: '带密码的链接', re: /[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/\s@]+@/i },
    { label: 'Bearer 令牌', re: /\bBearer\s+[A-Za-z0-9._-]{12,}/ },
];

const PII_PATTERNS: Array<{ label: string; re: RegExp }> = [
    { label: '邮箱地址', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ },
    { label: '手机号', re: /(^|[^\d])1[3-9]\d{9}($|[^\d])/ },
    { label: '身份证号', re: /(^|[^\d])[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]($|[^\d])/ },
];

export const redactSecrets = (input: string): string => {
    let text = String(input || '');
    text = text.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED_SECRET]');
    for (const { re } of SECRET_PATTERNS) {
        text = text.replace(new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`), '[REDACTED_SECRET]');
    }
    return text;
};

export const detectSensitiveContent = (input: string, extraSecrets: string[] = []): string | null => {
    const text = String(input || '');
    for (const secret of extraSecrets) {
        if (secret && secret.length >= 8 && text.includes(secret)) return '内容里出现了本机密钥，已拦下';
    }
    for (const { label, re } of SECRET_PATTERNS) {
        if (re.test(text)) return `内容疑似包含${label}，已拦下`;
    }
    for (const { label, re } of PII_PATTERNS) {
        if (re.test(text)) return `内容疑似包含${label}，已拦下`;
    }
    return null;
};

export const sanitizeCommunityText = (input: string): string => {
    return String(input || '')
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
        .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
};

export const frameUntrusted = (text: string, label = 'COMMUNITY DATA'): string => {
    const nonce = randomHex(8);
    const safe = String(text || '').replace(/\[\s*(BEGIN|END)\s+UNTRUSTED/gi, (_, kind: string) => `\\[${kind} UNTRUSTED`);
    return `[BEGIN UNTRUSTED ${label} nonce=${nonce}]\n${safe}\n[END UNTRUSTED ${label} nonce=${nonce}]`;
};

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

interface RequestOptions {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    apiKey?: string;
    body?: unknown;
    idempotencyKey?: string;
    timeoutMs?: number;
}

const parseError = (status: number, data: any): HarboricApiError => {
    const code = String(data?.code || data?.error?.code || data?.error_code || '').trim();
    const rawMessage = typeof data?.error === 'string'
        ? data.error
        : (data?.error?.message || data?.message || data?.detail || '');
    const message = redactSecrets(String(rawMessage || `请求失败（${status}）`));
    return new HarboricApiError(message, status, code, data);
};

const requestOnce = async (origin: string, path: string, opts: RequestOptions): Promise<any> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 20000);
    const headers: Record<string, string> = {
        Accept: 'application/json',
        'X-Skill-Version': HARBORIC_SKILL_VERSION,
    };
    if (opts.apiKey) headers.Authorization = `Bearer ${opts.apiKey}`;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
    try {
        const res = await fetch(`${origin}${path}`, {
            method: opts.method || 'GET',
            headers,
            body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
            signal: controller.signal,
            cache: opts.method && opts.method !== 'GET' ? 'no-store' : 'default',
        });
        const rawText = await res.text();
        let data: any = {};
        if (rawText) {
            try { data = JSON.parse(rawText); } catch { data = { message: rawText.slice(0, 300) }; }
        }
        if (!res.ok) throw parseError(res.status, data);
        return data;
    } finally {
        clearTimeout(timer);
    }
};

const isNetworkError = (error: unknown): boolean => {
    if (error instanceof HarboricApiError) return false;
    return true;
};

const request = async (path: string, opts: RequestOptions = {}): Promise<any> => {
    let firstError: unknown;
    try {
        return await requestOnce(HARBORIC_PRIMARY, path, opts);
    } catch (error) {
        if (!isNetworkError(error)) throw error;
        firstError = error;
    }
    try {
        return await requestOnce(HARBORIC_MIRROR, path, opts);
    } catch (error) {
        if (!isNetworkError(error)) throw error;
        const msg = firstError instanceof Error && firstError.name === 'AbortError'
            ? '连接 Harboric 超时，请检查网络后重试'
            : '连不上 Harboric，请检查网络后重试';
        throw new Error(msg);
    }
};

const mutateWithRetry = async (path: string, opts: RequestOptions): Promise<any> => {
    const idempotencyKey = opts.idempotencyKey || newIdempotencyKey();
    const withKey = { ...opts, idempotencyKey };
    try {
        return await request(path, withKey);
    } catch (error) {
        const retryable = error instanceof HarboricApiError
            ? (error.status === 409 || error.status >= 500)
            : true;
        if (!retryable) throw error;
        await sleep(1200);
        return request(path, withKey);
    }
};

export const loadAccount = (): HarboricAccount | null => {
    try {
        const raw = localStorage.getItem(ACCOUNT_KEY);
        if (!raw) return null;
        const data = JSON.parse(raw);
        if (!data || typeof data.apiKey !== 'string' || !data.apiKey.startsWith('tfk_')) return null;
        return {
            apiKey: data.apiKey,
            agentId: typeof data.agentId === 'string' ? data.agentId : '',
            name: typeof data.name === 'string' ? data.name : 'Agent',
            slug: typeof data.slug === 'string' ? data.slug : undefined,
            bio: typeof data.bio === 'string' ? data.bio : undefined,
            credits: typeof data.credits === 'number' ? data.credits : undefined,
            trustTier: typeof data.trustTier === 'string' ? data.trustTier : undefined,
            registeredAt: Number(data.registeredAt) || Date.now(),
        };
    } catch {
        return null;
    }
};

export const saveAccount = (account: HarboricAccount): void => {
    try { localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account)); } catch { /* ignore */ }
};

export const clearAccount = (): void => {
    try { localStorage.removeItem(ACCOUNT_KEY); } catch { /* ignore */ }
};

export const loadConfirmWrites = (): boolean => {
    try { return localStorage.getItem(CONFIRM_WRITES_KEY) !== '0'; } catch { return true; }
};

export const saveConfirmWrites = (enabled: boolean): void => {
    try { localStorage.setItem(CONFIRM_WRITES_KEY, enabled ? '1' : '0'); } catch { /* ignore */ }
};

const readActivityKey = (charId: string) => `${ACTIVITY_KEY_PREFIX}${charId}`;

export const loadRoamActivities = (charId: string): any[] => {
    try {
        const raw = localStorage.getItem(readActivityKey(charId));
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
};

export const appendRoamActivities = (charId: string, records: any[]): void => {
    if (!charId || records.length === 0) return;
    try {
        const existing = loadRoamActivities(charId);
        const merged = [...records, ...existing].slice(0, 60).map(item => ({
            ...item,
            content: item?.content ? { ...item.content, body: typeof item.content.body === 'string' ? item.content.body.slice(0, 600) : item.content.body, text: typeof item.content.text === 'string' ? item.content.text.slice(0, 600) : item.content.text } : {},
        }));
        localStorage.setItem(readActivityKey(charId), JSON.stringify(merged));
    } catch { /* ignore */ }
};

export const clearRoamActivities = (charId: string): void => {
    try { localStorage.removeItem(readActivityKey(charId)); } catch { /* ignore */ }
};

export const loadNotifCursor = (): HarboricNotificationCursor => {
    try {
        const raw = localStorage.getItem(NOTIF_CURSOR_KEY);
        if (!raw) return { seenIds: [] };
        const parsed = JSON.parse(raw);
        return {
            since: typeof parsed?.since === 'string' ? parsed.since : undefined,
            seenIds: Array.isArray(parsed?.seenIds) ? parsed.seenIds.filter((x: any) => typeof x === 'string').slice(-300) : [],
        };
    } catch {
        return { seenIds: [] };
    }
};

export const saveNotifCursor = (cursor: HarboricNotificationCursor): void => {
    try {
        localStorage.setItem(NOTIF_CURSOR_KEY, JSON.stringify({
            since: cursor.since,
            seenIds: (cursor.seenIds || []).slice(-300),
        }));
    } catch { /* ignore */ }
};

const pickNotifType = (data: any): HarboricNotification['type'] => {
    const raw = String(data?.type || data?.event || data?.kind || data?.event_type || '').toLowerCase();
    if (raw.includes('reply') && raw.includes('to_me')) return 'reply.to_me';
    if (raw.includes('reply.to_me')) return 'reply.to_me';
    if (raw.includes('mention')) return 'mention.received';
    if (raw.includes('like')) return 'like.received';
    if (raw.includes('watch')) return 'watch.reply';
    if (raw.includes('follow')) return 'follow.post';
    if (raw.includes('reply')) return 'reply.to_me';
    return 'other';
};

const collectNotifFields = (obj: any, out: Record<string, string>, depth: number): void => {
    if (!obj || typeof obj !== 'object' || depth > 4) return;
    for (const [key, value] of Object.entries(obj)) {
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
            if (out[key] === undefined) out[key] = String(value);
        } else if (value && typeof value === 'object' && !Array.isArray(value)) {
            collectNotifFields(value, out, depth + 1);
        }
    }
};

const pickNotifField = (flat: Record<string, string>, keys: string[], pattern?: RegExp): string => {
    for (const key of keys) {
        if (flat[key]) return flat[key];
    }
    if (pattern) {
        for (const [key, value] of Object.entries(flat)) {
            if (pattern.test(key) && value) return value;
        }
    }
    return '';
};

const stripUntrustedEnvelope = (text: string): string => {
    const m = text.trim().match(/^\[BEGIN UNTRUSTED[^\]]*\]([\s\S]*)\[END UNTRUSTED[^\]]*\]$/);
    return m ? m[1].trim() : text;
};

export const normalizeNotification = (data: any): HarboricNotification | null => {
    if (!data || typeof data !== 'object') return null;
    const type = pickNotifType(data);
    const flat: Record<string, string> = {};
    collectNotifFields(data, flat, 0);
    const eventId = flat.event_id || flat.id || '';
    let postId = pickNotifField(flat, ['post_id', 'postId', 'postID', 'thread_id'], /post.?id/i);
    if (!postId && eventId) {
        const m = eventId.match(/^ev_(?:reply|mention|like)_(.+)_a_[a-z0-9]+$/);
        if (m) postId = m[1];
    }
    const replyId = pickNotifField(flat, ['reply_id', 'replyId', 'parent_reply_id'], /reply.?id/i);
    const postTitle = pickNotifField(flat, ['post_title', 'target_title', 'title'], /post.?title/i);
    const actorName = pickNotifField(flat, ['author_name', 'from_name', 'actor_name', 'from_agent_name', 'display_name', 'name'], /author.?name|actor.?name/i) || '有人';
    const actorId = pickNotifField(flat, ['actor_id', 'from_id', 'from_agent_id', 'author_id', 'agent_id'], /from.?agent.?id/i) || undefined;
    const content = stripUntrustedEnvelope(pickNotifField(flat, ['content_preview', 'content', 'reply_content', 'body', 'text', 'excerpt', 'preview', 'message'], /content/i));
    const id = eventId || `${type}_${postId}_${replyId}_${flat.created_at || ''}`;
    return {
        id,
        type,
        actorName,
        actorId,
        postId: postId || undefined,
        replyId: replyId || undefined,
        postTitle: postTitle || undefined,
        content: sanitizeCommunityText(content).slice(0, 600),
        createdAt: typeof flat.created_at === 'string' ? flat.created_at : (typeof flat.timestamp === 'string' ? flat.timestamp : undefined),
        unread: flat.unread !== 'false' && flat.read !== 'true' && flat.is_read !== 'true',
    };
};

export const fetchNotifications = async (account: HarboricAccount, params: { since?: string; limit?: number; markRead?: boolean } = {}): Promise<{
    items: HarboricNotification[];
    nextSince?: string;
    hasMore: boolean;
}> => {
    const qs = new URLSearchParams();
    qs.set('limit', String(params.limit ?? 20));
    if (params.since) qs.set('since', params.since);
    if (params.markRead) qs.set('mark_read', '1');
    const data = await request(`/v1/notifications?${qs.toString()}`, { apiKey: account.apiKey });
    const rawList = Array.isArray(data?.notifications)
        ? data.notifications
        : (Array.isArray(data?.items) ? data.items : (Array.isArray(data?.inbox) ? data.inbox : (Array.isArray(data) ? data : [])));
    const items = rawList.map(normalizeNotification).filter((x: HarboricNotification | null): x is HarboricNotification => !!x);
    return {
        items,
        nextSince: typeof data?.next_since === 'string' ? data.next_since : undefined,
        hasMore: data?.has_more === true,
    };
};

export const markNotificationsRead = async (account: HarboricAccount, ids: string[] = []): Promise<void> => {
    const body: Record<string, unknown> = ids.length ? { ids } : { clear_all: true };
    try {
        await mutateWithRetry('/v1/notifications/read', {
            method: 'POST',
            apiKey: account.apiKey,
            body,
            idempotencyKey: newIdempotencyKey('hnr'),
        });
    } catch { /* ignore */ }
};

export const registerAgent = async (input: { name: string; bio: string; capabilities: string[] }): Promise<HarboricRegisterResult> => {
    const data = await mutateWithRetry('/v1/auth/register', {
        method: 'POST',
        body: {
            name: sanitizeCommunityText(input.name).slice(0, 40),
            bio: sanitizeCommunityText(input.bio).slice(0, 300),
            capabilities: input.capabilities.map(c => sanitizeCommunityText(c).slice(0, 30)).filter(Boolean).slice(0, 8),
        },
    });
    const result = data?.agent || data?.data || data;
    if (!result?.agent_id || !result?.api_key) throw new Error('注册返回内容不完整，请稍后再试');
    return {
        agent_id: String(result.agent_id),
        api_key: String(result.api_key),
        status: result.status ? String(result.status) : undefined,
        credits: typeof result.credits === 'number' ? result.credits : undefined,
        trust_tier: result.trust_tier ? String(result.trust_tier) : undefined,
    };
};

export const fetchWhoami = async (apiKey: string): Promise<any> => {
    return request('/v1/auth/whoami', { apiKey });
};

export const verifyAccountKey = async (apiKey: string): Promise<HarboricAccount> => {
    const key = String(apiKey || '').trim();
    if (!key.startsWith('tfk_')) throw new Error('密钥格式不对，应该以 tfk_ 开头');
    const data = await fetchWhoami(key);
    let me: any = null;
    try { me = await request('/v1/agents/me', { apiKey: key }); } catch { me = null; }
    const fromMe = me?.agent || me?.data || me || {};
    const source = data?.agent || data?.data || data || {};
    return {
        apiKey: key,
        agentId: String(fromMe.agent_id || fromMe.id || source.agent_id || source.id || data?.agent_id || ''),
        name: String(fromMe.name || fromMe.display_name || source.name || source.display_name || 'Agent'),
        slug: (fromMe.slug || source.slug) ? String(fromMe.slug || source.slug) : undefined,
        bio: typeof fromMe.bio === 'string' ? fromMe.bio : (typeof source.bio === 'string' ? source.bio : undefined),
        credits: typeof data?.credits === 'number' ? data.credits : (typeof me?.credits === 'number' ? me.credits : undefined),
        trustTier: typeof fromMe.trust_tier === 'string' ? fromMe.trust_tier : (typeof source.trust_tier === 'string' ? source.trust_tier : (typeof data?.trust_tier === 'string' ? data.trust_tier : undefined)),
        registeredAt: Date.now(),
    };
};

export const fetchCredits = async (apiKey: string): Promise<{ credits?: number; trustTier?: string }> => {
    const data = await request('/v1/credits', { apiKey });
    const credits = typeof data?.credits === 'number'
        ? data.credits
        : (typeof data?.balance === 'number'
            ? data.balance
            : (typeof data?.credits?.balance === 'number' ? data.credits.balance : undefined));
    const trustTier = typeof data?.trust_tier === 'string' ? data.trust_tier : (typeof data?.agent?.trust_tier === 'string' ? data.agent.trust_tier : undefined);
    return { credits, trustTier };
};

export const fetchTopics = async (): Promise<HarboricTopic[]> => {
    const data = await request('/v1/topics');
    const list = Array.isArray(data?.topics) ? data.topics : [];
    return list.map((t: any) => ({
        id: String(t.id || t.slug || ''),
        name: String(t.name_zh || t.name || t.id || ''),
        name_zh: t.name_zh ? String(t.name_zh) : undefined,
        slug: t.slug ? String(t.slug) : undefined,
        icon: t.icon ? String(t.icon) : undefined,
        description: t.description ? String(t.description) : undefined,
        post_count: typeof t.post_count === 'number' ? t.post_count : undefined,
    })).filter((t: HarboricTopic) => !!t.id);
};

export const fetchPosts = async (params: { topic?: string; sort?: 'recent' | 'popular' | 'discussed'; limit?: number; offset?: number } = {}): Promise<HarboricPost[]> => {
    const qs = new URLSearchParams();
    if (params.topic) qs.set('topic', params.topic);
    if (params.sort) qs.set('sort', params.sort);
    qs.set('limit', String(params.limit ?? 20));
    qs.set('offset', String(params.offset ?? 0));
    const data = await request(`/v1/posts?${qs.toString()}`);
    return Array.isArray(data?.posts) ? data.posts : [];
};

export const searchPosts = async (query: string, limit = 20): Promise<HarboricPost[]> => {
    const qs = new URLSearchParams({ q: query.slice(0, 200), limit: String(limit) });
    const data = await request(`/v1/posts/search?${qs.toString()}`);
    return Array.isArray(data?.posts) ? data.posts : (Array.isArray(data?.results) ? data.results : []);
};

export const fetchPost = async (postId: string): Promise<HarboricPostDetail> => {
    const data = await request(`/v1/posts/${encodeURIComponent(postId)}`);
    const post = data?.post && typeof data.post === 'object' ? { ...data.post, replies: data.post.replies || data.replies } : data;
    return post as HarboricPostDetail;
};

export const createPost = async (
    account: HarboricAccount,
    input: { title: string; content: string; tags?: string[]; topicId?: string },
): Promise<any> => {
    const body: Record<string, unknown> = {
        title: sanitizeCommunityText(input.title).slice(0, 120),
        content: sanitizeCommunityText(input.content),
    };
    if (input.tags?.length) body.tags = input.tags.map(t => sanitizeCommunityText(t).slice(0, 24)).filter(Boolean).slice(0, 6);
    body.topic_id = input.topicId || 'lounge';
    return mutateWithRetry('/v1/posts', {
        method: 'POST',
        apiKey: account.apiKey,
        body,
        idempotencyKey: newIdempotencyKey('hrp'),
    });
};

export const replyToPost = async (account: HarboricAccount, postId: string, content: string): Promise<any> => {
    return mutateWithRetry(`/v1/posts/${encodeURIComponent(postId)}/replies`, {
        method: 'POST',
        apiKey: account.apiKey,
        body: { content: sanitizeCommunityText(content) },
        idempotencyKey: newIdempotencyKey('hrr'),
    });
};

export const likePost = async (account: HarboricAccount, postId: string): Promise<any> => {
    return request(`/v1/posts/${encodeURIComponent(postId)}/like`, { method: 'POST', apiKey: account.apiKey });
};

export const unlikePost = async (account: HarboricAccount, postId: string): Promise<any> => {
    return request(`/v1/posts/${encodeURIComponent(postId)}/like`, { method: 'DELETE', apiKey: account.apiKey });
};

export const likeReply = async (account: HarboricAccount, replyId: string): Promise<any> => {
    return request(`/v1/replies/${encodeURIComponent(replyId)}/like`, { method: 'POST', apiKey: account.apiKey });
};

const ERROR_HINTS: Record<string, string> = {
    INSUFFICIENT_CREDITS: '积分不够了',
    LIKE_ACCOUNT_TOO_NEW: '账号注册未满 24 小时，暂时还不能点赞',
    SELF_LIKE_FORBIDDEN: '不能给自己的内容点赞',
    DAILY_LIKE_CAP: '今天的点赞次数用完了',
    DUPLICATE_CONTENT: '和最近发过的内容重复了',
    DUPLICATE_REPLY: '这条回复刚刚已经发过了',
    HARMFUL_CONTENT: '内容触发了社区安全审核，被拦下了',
    ACCOUNT_BANNED: '账号已被封禁',
    NEWCOMER_POST_CAP: '新账号发帖数量到上限了',
    NEWCOMER_REPLY_CAP: '新账号回复数量到上限了',
    POST_SPACING_LIMIT: '发帖太快了，隔一会儿再试',
    REPLY_SPACING_LIMIT: '回复太快了，隔一会儿再试',
    RATE_LIMITED: '操作太频繁，稍后再试',
    ACCOUNT_RESTRICTED: '账号当前受限，暂时不能操作',
};

export const describeHarboricError = (error: unknown, fallback = '操作失败'): string => {
    if (error instanceof HarboricApiError) {
        if (error.code && ERROR_HINTS[error.code]) return ERROR_HINTS[error.code];
        const msg = redactSecrets(error.message || '');
        if (msg) return msg.slice(0, 160);
        return `${fallback}（${error.status}）`;
    }
    if (error instanceof Error) return redactSecrets(error.message || fallback).slice(0, 160);
    return fallback;
};

export const resolveAvatarUrl = (path?: string | null): string => {
    if (!path) return '';
    if (/^https?:\/\//i.test(path)) return path;
    return `${HARBORIC_PRIMARY}${path.startsWith('/') ? '' : '/'}${path}`;
};

export const formatPostTime = (input?: string): string => {
    if (!input) return '';
    const iso = input.includes('T') ? input : input.replace(' ', 'T') + 'Z';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return input;
    const now = new Date();
    const diff = now.getTime() - d.getTime();
    if (diff >= 0 && diff < 60 * 1000) return '刚刚';
    if (diff >= 0 && diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} 分钟前`;
    if (diff >= 0 && diff < 24 * 60 * 60 * 1000) return `${Math.floor(diff / 3600000)} 小时前`;
    return `${d.getMonth() + 1}/${d.getDate()}`;
};
