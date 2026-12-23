import { hashText, type RssFeedKind, type RssFeedSource } from './types';

export interface FeedCandidate {
    id: string;
    feed: string;
    feedUrl: string;
    category: string;
    kind: RssFeedKind;
    title: string;
    link: string;
    summary: string;
    fullText?: string;
    pubAt?: number;
    duration?: string;
}

interface RawItem {
    title?: string;
    link?: string;
    guid?: string;
    description?: string;
    content?: string;
    pubDate?: string;
    duration?: string;
}

const FETCH_TIMEOUT_MS = 15000;
export const ARTICLE_FULL_TEXT_MAX = 8000;
export const ARTICLE_MIN_BODY_CHARS = 600;

export function decodeEntities(input: string): string {
    return input
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
            const code = parseInt(hex, 16);
            return Number.isFinite(code) ? String.fromCodePoint(code) : '';
        })
        .replace(/&#(\d+);/g, (_, dec) => {
            const code = parseInt(dec, 10);
            return Number.isFinite(code) ? String.fromCodePoint(code) : '';
        })
        .replace(/&nbsp;/gi, ' ')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&amp;/gi, '&');
}

export function stripHtml(input: string): string {
    const withoutTags = input.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ');
    return decodeEntities(withoutTags).replace(/\s+/g, ' ').trim();
}

export function normalizeArticleText(input: string): string {
    const text = String(input || '')
        .replace(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<\/(p|div|li|h[1-6]|blockquote|section|article)\s*>|<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, ' ');
    return decodeEntities(text)
        .split('\n')
        .map(line => line.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .join('\n')
        .slice(0, ARTICLE_FULL_TEXT_MAX)
        .trim();
}

export function longestArticleBody(...parts: (string | undefined)[]): string {
    return parts
        .map(part => normalizeArticleText(part || ''))
        .sort((a, b) => b.length - a.length)[0] || '';
}

function unwrapCdata(input: string): string {
    return input.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim();
}

function pickTag(block: string, tagPattern: string): string {
    const m = block.match(new RegExp(`<${tagPattern}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagPattern}>`, 'i'));
    return m ? unwrapCdata(m[1]) : '';
}

function extractLink(block: string): string {
    const plain = pickTag(block, 'link');
    if (plain && /^https?:\/\//i.test(plain.trim())) return plain.trim();
    const atom = block.match(/<link\b[^>]*\bhref\s*=\s*["']([^"']+)["']/i);
    if (atom) return decodeEntities(atom[1].trim());
    return plain.trim();
}

export function parseFeedXml(xml: string): RawItem[] {
    const blocks = [
        ...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi),
    ].map(m => m[1]);
    if (blocks.length === 0) {
        for (const m of xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)) blocks.push(m[1]);
    }
    return blocks.map(block => {
        const enclosure = block.match(/<enclosure\b[^>]*\burl\s*=\s*["']([^"']+)["']/i);
        return {
            title: pickTag(block, 'title'),
            link: extractLink(block),
            guid: pickTag(block, 'guid') || pickTag(block, 'id') || enclosure?.[1] || '',
            description: pickTag(block, 'description') || pickTag(block, 'summary'),
            content: pickTag(block, 'content:encoded') || pickTag(block, 'content'),
            pubDate: pickTag(block, 'pubDate') || pickTag(block, 'published') || pickTag(block, 'updated'),
            duration: pickTag(block, 'itunes:duration'),
        };
    });
}

function parseRss2Json(data: any): RawItem[] {
    if (!data || data.status !== 'ok' || !Array.isArray(data.items)) return [];
    return data.items.map((it: any) => ({
        title: String(it.title || ''),
        link: String(it.link || ''),
        guid: String(it.guid || it.link || ''),
        description: String(it.description || ''),
        content: String(it.content || ''),
        pubDate: String(it.pubDate || ''),
        duration: it.duration ? String(it.duration) : '',
    }));
}

function parsePubDate(value?: string): number | undefined {
    if (!value) return undefined;
    const ts = Date.parse(value);
    return Number.isFinite(ts) ? ts : undefined;
}

function toCandidate(feed: RssFeedSource, item: RawItem): FeedCandidate | null {
    const title = stripHtml(String(item.title || '')).trim();
    const link = String(item.link || '').trim();
    if (!title || !link) return null;
    const summary = stripHtml(String(item.description || '')).slice(0, 600);
    const rssBody = longestArticleBody(item.content, item.description);
    const fullText = rssBody.length >= ARTICLE_MIN_BODY_CHARS ? rssBody : undefined;
    const dedupKey = `${feed.url}|${item.guid || link || title}`;
    const duration = item.duration ? String(item.duration).trim().slice(0, 24) : undefined;
    return {
        id: `${feed.kind === 'podcast' ? 'pod' : 'site'}:${hashText(dedupKey)}`,
        feed: feed.name,
        feedUrl: feed.url,
        category: feed.category,
        kind: feed.kind,
        title: title.slice(0, 140),
        link,
        summary,
        fullText,
        pubAt: parsePubDate(item.pubDate),
        duration: duration || undefined,
    };
}

async function fetchDirect(feed: RssFeedSource): Promise<FeedCandidate[]> {
    const res = await fetch(feed.url, {
        method: 'GET',
        headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    if (!/<(rss|feed|rdf:RDF)\b/i.test(xml)) throw new Error('不是 RSS');
    return parseFeedXml(xml)
        .map(item => toCandidate(feed, item))
        .filter((x): x is FeedCandidate => !!x);
}

async function fetchRss2Json(feed: RssFeedSource, limit: number): Promise<FeedCandidate[]> {
    const url = `https://api.rss2json.com/v1/api.json?count=${limit}&rss_url=${encodeURIComponent(feed.url)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS + 5000) });
    if (!res.ok) throw new Error(`rss2json HTTP ${res.status}`);
    const data = await res.json();
    const raw = parseRss2Json(data);
    if (raw.length === 0) throw new Error('rss2json 没有条目');
    return raw
        .map(item => toCandidate(feed, item))
        .filter((x): x is FeedCandidate => !!x);
}

export async function fetchFeedCandidates(feed: RssFeedSource, limit = 6): Promise<FeedCandidate[]> {
    try {
        const proxied = await fetchRss2Json(feed, limit);
        if (proxied.length > 0) return proxied.slice(0, limit);
    } catch { /* 代理失败时再试直连 */ }
    try {
        const direct = await fetchDirect(feed);
        return direct.slice(0, limit);
    } catch {
        return [];
    }
}

export async function fetchAllFeedCandidates(
    feeds: readonly RssFeedSource[],
    limitPerFeed = 5,
): Promise<{ candidates: FeedCandidate[]; failed: string[] }> {
    const candidates: FeedCandidate[] = [];
    const failed: string[] = [];
    const queue = [...feeds];
    const worker = async () => {
        while (queue.length) {
            const feed = queue.shift()!;
            try {
                const items = await fetchFeedCandidates(feed, limitPerFeed);
                if (items.length === 0) failed.push(feed.name);
                candidates.push(...items);
            } catch {
                failed.push(feed.name);
            }
        }
    };
    await Promise.all(Array.from({ length: 4 }, () => worker()));
    return { candidates, failed };
}

export function pickFreshCandidates(
    candidates: FeedCandidate[],
    seenIds: ReadonlySet<string>,
    limit = 12,
): FeedCandidate[] {
    const fresh = candidates.filter(c => !seenIds.has(c.id));
    fresh.sort((a, b) => (b.pubAt || 0) - (a.pubAt || 0));
    return fresh.slice(0, limit);
}
